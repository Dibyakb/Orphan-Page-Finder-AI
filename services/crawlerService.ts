import { PageNode } from '../types';

// Using a public CORS proxy is necessary for client-side only crawling
// In a production app, this would be a dedicated backend service.
const CORS_PROXY = "https://api.allorigins.win/raw?url=";

export const normalizeUrl = (url: string, baseUrl: string): string => {
  try {
    // Remove fragments
    const urlObj = new URL(url, baseUrl);
    urlObj.hash = '';
    
    // Normalize trailing slashes for consistency
    let cleanUrl = urlObj.toString();
    if (cleanUrl.endsWith('/') && cleanUrl.length > 1) {
      cleanUrl = cleanUrl.slice(0, -1);
    }
    return cleanUrl;
  } catch (e) {
    return '';
  }
};

export const isInternalLink = (url: string, domain: string): boolean => {
  try {
    const urlObj = new URL(url);
    return urlObj.hostname === domain || urlObj.hostname.endsWith(`.${domain}`);
  } catch {
    return false;
  }
};

export const fetchPage = async (url: string): Promise<{ html: string; status: number; finalUrl: string }> => {
  try {
    const targetUrl = CORS_PROXY + encodeURIComponent(url);
    const response = await fetch(targetUrl, {
      method: 'GET',
      // We don't set custom headers here because AllOrigins might strip them or CORS might block them
    });

    if (!response.ok) {
      return { html: '', status: response.status, finalUrl: url };
    }

    const html = await response.text();
    return { html, status: response.status, finalUrl: url };
  } catch (error) {
    console.error(`Fetch error for ${url}:`, error);
    return { html: '', status: 0, finalUrl: url };
  }
};

export const extractLinks = (html: string, baseUrl: string): string[] => {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const anchors = Array.from(doc.querySelectorAll('a[href]'));
    
    const links = anchors
      .map(a => {
        const href = a.getAttribute('href');
        if (!href) return '';
        // Skip mailto, tel, javascript
        if (href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:') || href.startsWith('#')) return '';
        return normalizeUrl(href, baseUrl);
      })
      .filter(link => link.length > 0);

    // Unique links only
    return Array.from(new Set(links));
  } catch (e) {
    return [];
  }
};

// Helper to extract URLs from XML content
const parseSitemapXml = (xml: string): string[] => {
  const urls: string[] = [];
  const regex = /<loc>(.*?)<\/loc>/g;
  let match;
  while ((match = regex.exec(xml)) !== null) {
     urls.push(match[1].trim());
  }
  return urls;
}

// Improved Sitemap Fetcher that handles Sitemap Indexes and filters non-HTML files
export const fetchSitemap = async (domainUrl: string): Promise<string[]> => {
  const domain = new URL(domainUrl).origin;
  const candidates = [
    '/sitemap.xml',
    '/sitemap_index.xml',
    '/wp-sitemap.xml'
  ];

  const processedSitemaps = new Set<string>();
  const pageUrls = new Set<string>();
  // Initialize queue with common sitemap locations
  const sitemapQueue = candidates.map(p => {
    // Construct absolute URL properly
    try {
      return new URL(p, domain).toString();
    } catch {
      return domain + p;
    }
  });

  // Limit to avoid infinite loops or excessive requests in client-side environment
  const MAX_SITEMAPS_TO_FETCH = 10;
  let fetchCount = 0;

  while (sitemapQueue.length > 0 && fetchCount < MAX_SITEMAPS_TO_FETCH) {
    const url = sitemapQueue.shift()!;
    if (processedSitemaps.has(url)) continue;
    
    processedSitemaps.add(url);
    fetchCount++;

    try {
      const { html, status } = await fetchPage(url);
      if (status !== 200 || !html) continue;

      // Check if it's a Sitemap Index
      if (html.includes('<sitemapindex')) {
        const childSitemaps = parseSitemapXml(html);
        childSitemaps.forEach(childUrl => {
          const normalizedChild = normalizeUrl(childUrl, domain);
          if (normalizedChild && !processedSitemaps.has(normalizedChild)) {
            sitemapQueue.push(normalizedChild);
          }
        });
      } 
      // Assume UrlSet (standard sitemap)
      else {
        const urls = parseSitemapXml(html);
        urls.forEach(p => {
          const normalized = normalizeUrl(p, domain);
          if (normalized) pageUrls.add(normalized);
        });
      }
    } catch (e) {
      console.warn(`Failed to process sitemap: ${url}`, e);
    }
  }

  // Filter out the sitemap files themselves and other non-page assets
  return Array.from(pageUrls).filter(url => {
    const lower = url.toLowerCase();
    // Exclude sitemaps that might have been picked up as pages
    if (lower.includes('sitemap') && lower.endsWith('.xml')) return false;
    
    // Exclude common non-html assets
    const nonHtmlExtensions = ['.xml', '.pdf', '.jpg', '.jpeg', '.png', '.gif', '.svg', '.css', '.js', '.json'];
    return !nonHtmlExtensions.some(ext => lower.endsWith(ext));
  });
};