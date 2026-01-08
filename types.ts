export interface PageNode {
  url: string;
  status: number | 'pending' | 'error';
  inboundLinks: number;
  outboundLinks: string[]; // List of URLs this page points to
  isExternal: boolean;
  source?: string; // Where we found this link originally
}

export interface CrawlStats {
  pagesCrawled: number;
  orphansFound: number;
  totalInternalLinks: number;
  queueSize: number;
  elapsedTime: number;
}

export type LogMessage = {
  id: string;
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
  timestamp: number;
};

export enum CrawlStatus {
  IDLE,
  CRAWLING,
  COMPLETED,
  PAUSED,
  ERROR
}
