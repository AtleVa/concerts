const fetch = require('node-fetch');
const cheerio = require('cheerio');
const { stripHtml, truncate } = require('../utils/text');
const { extractNorwegianDate } = require('../utils/norwegianDate');

const SOURCE_ID = 'stavangeren';
const SOURCE_NAME = 'Stavangeren';
const API_BASE = 'https://www.stavangeren.no/wp-json/wp/v2';

/**
 * Stavangeren runs WordPress with a custom "event" post type that is
 * exposed through the standard WP REST API. This is a stable, structured
 * JSON source (no HTML scraping needed).
 */
async function fetchEventsFromApi() {
  const url = `${API_BASE}/event?per_page=50&orderby=date&order=desc&_embed=1`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'concert-aggregator/1.0 (+stavanger-events)' },
  });

  if (!res.ok) {
    throw new Error(`Stavangeren API responded with ${res.status}`);
  }

  const posts = await res.json();

  return posts.map((post) => {
    const media =
      post._embedded &&
      post._embedded['wp:featuredmedia'] &&
      post._embedded['wp:featuredmedia'][0];

    const plainContent = stripHtml(post.content && post.content.rendered);
    const plainTitle = stripHtml(post.title && post.title.rendered);
    // The WP REST API doesn't expose a structured "event date" field - only
    // publish/modified timestamps. Most listings mention the actual date in
    // the body text (e.g. "den 21 august kl 21.00"), so we parse it from
    // there and only fall back to null (unknown) rather than the misleading
    // publish date.
    const date = extractNorwegianDate(`${plainTitle} ${plainContent}`, new Date(post.date));

    return {
      id: `${SOURCE_ID}-${post.id}`,
      source: SOURCE_ID,
      sourceName: SOURCE_NAME,
      title: plainTitle,
      date,
      description: truncate(plainContent, 400),
      image: (media && media.source_url) || null,
      url: post.link,
      venue: SOURCE_NAME,
    };
  });
}

const PROGRAM_URL = 'https://www.stavangeren.no/program/';
const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'nb-NO,nb;q=0.9',
};
const NO_MONTHS = {
  januar: 0, februar: 1, mars: 2, april: 3, mai: 4, juni: 5,
  juli: 6, august: 7, september: 8, oktober: 9, november: 10, desember: 11,
};

// Parses "Torsdag 18. mars 2027, kl. 20:00", "Søndag 29. november, kl. 18:00"
// or ranges like "Onsdag 24. februar - Fredag 19. mars 2027" (start date used).
function parseListingDate(text, now) {
  const dates = [...text.matchAll(/(\d{1,2})\.\s*([a-zæøå]+)(?:\s+(\d{4}))?/gi)];
  if (dates.length === 0) return null;

  const [, day, monthName, yearText] = dates[0];
  const month = NO_MONTHS[monthName.toLowerCase()];
  if (month === undefined) return null;

  const explicitYear = yearText || (dates.find((d) => d[3]) || [])[3];
  const time = text.match(/kl\.?\s*(\d{1,2})[:.](\d{2})/i);
  const hours = time ? Number(time[1]) : 20;
  const minutes = time ? Number(time[2]) : 0;

  let year = explicitYear ? Number(explicitYear) : now.getFullYear();
  let date = new Date(year, month, Number(day), hours, minutes);
  if (!explicitYear) {
    const oneWeekAgo = new Date(now);
    oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
    if (date < oneWeekAgo) date = new Date(year + 1, month, Number(day), hours, minutes);
  }
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

// The REST API has no structured event date (and Cloudflare serves the HTML
// only to browser-like headers), so the program page is the accurate source.
async function fetchEventsFromHtml() {
  const res = await fetch(PROGRAM_URL, { headers: BROWSER_HEADERS });
  if (!res.ok) {
    throw new Error(`Stavangeren program page responded with ${res.status}`);
  }

  const $ = cheerio.load(await res.text());
  const now = new Date();
  const events = [];

  $('div.event').each((_, el) => {
    const $el = $(el);
    const link = $el.find('.textual-content h3 a').first();
    const url = link.attr('href');
    const title = stripHtml(link.text());
    if (!url || !title) return;

    const style = $el.find('figure.image').attr('style') || '';
    const imageMatch = style.match(/url\(([^)]+)\)/);

    events.push({
      id: `${SOURCE_ID}-${url.split('/').filter(Boolean).pop().split('-')[0]}`,
      source: SOURCE_ID,
      sourceName: SOURCE_NAME,
      title,
      date: parseListingDate($el.find('.textual-content p').first().text(), now),
      description: null,
      image: imageMatch ? imageMatch[1].replace(/^['"]|['"]$/g, '') : null,
      url,
      venue: SOURCE_NAME,
    });
  });

  if (events.length === 0) {
    throw new Error('No events found on Stavangeren program page');
  }
  return events;
}

async function fetchEvents() {
  try {
    return await fetchEventsFromHtml();
  } catch (err) {
    console.warn(`Stavangeren HTML scrape failed (${err.message}); falling back to REST API`);
    return fetchEventsFromApi();
  }
}

module.exports = { id: SOURCE_ID, name: SOURCE_NAME, fetchEvents };
