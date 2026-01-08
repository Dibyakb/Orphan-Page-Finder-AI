import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Play, Pause, RefreshCw, AlertCircle, Bot, Link as LinkIcon, Globe, FileWarning } from 'lucide-react';
import { CrawlStatus, PageNode, LogMessage, CrawlStats } from './types';
import { normalizeUrl, isInternalLink, fetchPage, extractLinks, fetchSitemap } from './services/crawlerService';
import { ProgressBar } from './components/ProgressBar';
import { ResultsTable } from './components/ResultsTable';
import { GoogleGenAI } from "@google/genai";

const MAX_PAGES_LIMIT = 200; // Safety limit for browser-based crawling

function App() {
  const [urlInput, setUrlInput] = useState('https://example.com');
  const [status, setStatus] = useState<CrawlStatus>(CrawlStatus.IDLE);
  const [logs, setLogs] = useState<LogMessage[]>([]);
  const [activeTab, setActiveTab] = useState<'orphans' | 'all' | 'broken'>('orphans');
  
  // Ref for data to be accessible inside async loops without stale state
  const pagesRef = useRef<Map<string, PageNode>>(new Map());
  const queueRef = useRef<string[]>([]);
  const abortControllerRef = useRef<AbortController | null>(null);
  
  // Force update to render UI
  const [, setTick] = useState(0); 

  const [aiAnalysis, setAiAnalysis] = useState<string>('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  const addLog = (message: string, type: LogMessage['type'] = 'info') => {
    setLogs(prev => [...prev.slice(-49), {
      id: Math.random().toString(36).substr(2, 9),
      timestamp: Date.now(),
      type,
      message
    }]);
  };

  const getStats = (): CrawlStats => {
    // Explicitly cast to PageNode[] to fix TS 'unknown' inference error
    const all = Array.from(pagesRef.current.values()) as PageNode[];
    const internal = all.filter(p => !p.isExternal);
    return {
      pagesCrawled: internal.filter(p => p.status !== 'pending').length,
      orphansFound: internal.filter(p => p.inboundLinks === 0).length,
      totalInternalLinks: internal.reduce((acc, p) => acc + p.outboundLinks.length, 0),
      queueSize: queueRef.current.length,
      elapsedTime: 0
    };
  };

  const startCrawl = async () => {
    if (!urlInput) return;
    
    // Reset
    pagesRef.current = new Map();
    queueRef.current = [];
    setLogs([]);
    setAiAnalysis('');
    setStatus(CrawlStatus.CRAWLING);
    abortControllerRef.current = new AbortController();

    try {
      const startUrl = normalizeUrl(urlInput, urlInput);
      const domain = new URL(startUrl).hostname;
      
      addLog(`Starting crawl for ${domain}...`, 'info');
      addLog(`Checking for sitemap to identify orphans...`, 'info');

      // 1. Try to find Sitemap (Crucial for finding orphans in a crawler context)
      // Because a crawler starting from Home will technically NEVER find a page with 0 inbound links
      // unless we seed the "Known Universe" with pages from the sitemap first.
      const sitemapUrls = await fetchSitemap(startUrl);
      
      if (sitemapUrls.length > 0) {
        addLog(`Found ${sitemapUrls.length} pages in sitemap. Seeding database...`, 'success');
        sitemapUrls.forEach(u => {
          if (!pagesRef.current.has(u)) {
             pagesRef.current.set(u, {
              url: u,
              status: 'pending',
              inboundLinks: 0, // Starts at 0. If crawler finds it, this goes up.
              outboundLinks: [],
              isExternal: false
            });
          }
        });
      } else {
        addLog(`No sitemap found. Crawler will only find connected pages. Orphans shown will be pages found via external links or dead-ends.`, 'warning');
      }

      // Add start URL to queue if not present
      if (!pagesRef.current.has(startUrl)) {
        pagesRef.current.set(startUrl, {
          url: startUrl,
          status: 'pending',
          inboundLinks: 0, // Root has 0 internal inbound
          outboundLinks: [],
          isExternal: false
        });
      }
      queueRef.current.push(startUrl);
      setTick(t => t + 1);

      // Main Loop
      while (queueRef.current.length > 0 && pagesRef.current.size < MAX_PAGES_LIMIT) {
        if (abortControllerRef.current?.signal.aborted) break;

        const currentUrl = queueRef.current.shift()!;
        const currentNode = pagesRef.current.get(currentUrl);

        if (!currentNode || currentNode.status !== 'pending') continue;

        // Visual update
        addLog(`Crawling: ${currentUrl}`, 'info');
        setTick(t => t + 1);

        // Fetch
        const { html, status: httpStatus } = await fetchPage(currentUrl);
        
        // Update Node
        currentNode.status = httpStatus;
        
        if (httpStatus === 200 && html) {
          const links = extractLinks(html, currentUrl);
          const internalLinks = links.filter(l => isInternalLink(l, domain));
          
          currentNode.outboundLinks = internalLinks;

          // Process neighbors
          for (const link of internalLinks) {
            let neighbor = pagesRef.current.get(link);
            
            if (!neighbor) {
              // Discovered new page
              neighbor = {
                url: link,
                status: 'pending',
                inboundLinks: 0,
                outboundLinks: [],
                isExternal: false
              };
              pagesRef.current.set(link, neighbor);
              // Only add to queue if we haven't reached limit
              if (pagesRef.current.size < MAX_PAGES_LIMIT) {
                queueRef.current.push(link);
              }
            }

            // Increment inbound count for the neighbor
            neighbor.inboundLinks++;
          }
        } else {
          addLog(`Failed to fetch ${currentUrl} (Status: ${httpStatus})`, 'error');
        }

        // Delay to prevent UI freeze and rate limiting
        await new Promise(r => setTimeout(r, 200)); 
      }

      if (pagesRef.current.size >= MAX_PAGES_LIMIT) {
        addLog(`Hit safety limit of ${MAX_PAGES_LIMIT} pages. Stopping.`, 'warning');
      }

      setStatus(CrawlStatus.COMPLETED);
      addLog('Crawl finished!', 'success');
      setTick(t => t + 1);

    } catch (e: any) {
      addLog(`Critical error: ${e.message}`, 'error');
      setStatus(CrawlStatus.ERROR);
    }
  };

  const stopCrawl = () => {
    abortControllerRef.current?.abort();
    setStatus(CrawlStatus.PAUSED);
    addLog('Crawl stopped by user.', 'warning');
  };

  const analyzeWithGemini = async () => {
    if (!process.env.API_KEY) {
      alert("Please ensure your API_KEY is set in the environment variables (metadata.json not suitable for secrets, usually injected). For this demo, we assume valid environment.");
      // Proceeding assuming key is present or error will be caught
    }
    
    setIsAnalyzing(true);
    const stats = getStats();
    // Explicitly cast to PageNode[] to fix TS 'unknown' inference error
    const orphans = (Array.from(pagesRef.current.values()) as PageNode[])
      .filter(p => !p.isExternal && p.inboundLinks === 0)
      .slice(0, 10)
      .map(p => p.url);

    const prompt = `
      I have crawled a website (${urlInput}) and found the following statistics:
      - Total Pages Scanned: ${stats.pagesCrawled}
      - Potential Orphaned Pages Found: ${stats.orphansFound}
      - Total Internal Links: ${stats.totalInternalLinks}

      Here are a few examples of orphaned pages found (pages with 0 internal links pointing to them):
      ${orphans.join('\n')}

      Please provide a brief technical SEO analysis. 
      1. Why are orphaned pages bad for SEO?
      2. Suggestions on how to fix these specific orphans based on their URLs (infer context from URL slug if possible).
      3. General advice for site structure.
      Keep it concise and actionable. Format in Markdown.
    `;

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: prompt,
      });
      
      setAiAnalysis(response.text || 'No analysis generated.');
    } catch (error: any) {
      setAiAnalysis(`Error generating analysis: ${error.message}. Please check your API Key.`);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const stats = getStats();

  return (
    <div className="min-h-screen flex flex-col font-sans text-slate-900 bg-slate-50">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-10 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe className="w-6 h-6 text-primary" />
            <h1 className="text-xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-primary to-blue-700">
              OrphanPage Finder AI
            </h1>
          </div>
          <div className="text-xs text-slate-500 hidden sm:block">
            Client-Side Crawler (CORS Proxy Enabled)
          </div>
        </div>
      </header>

      <main className="flex-grow max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        
        {/* Input Section */}
        <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <label className="block text-sm font-medium text-slate-700 mb-2">Target Website URL</label>
          <div className="flex gap-4 flex-col sm:flex-row">
            <div className="relative flex-grow">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <LinkIcon className="h-5 w-5 text-slate-400" />
              </div>
              <input
                type="url"
                className="block w-full pl-10 pr-3 py-3 border border-slate-300 rounded-lg focus:ring-primary focus:border-primary transition-colors"
                placeholder="https://example.com"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                disabled={status === CrawlStatus.CRAWLING}
              />
            </div>
            
            {status === CrawlStatus.CRAWLING ? (
               <button
                onClick={stopCrawl}
                className="flex items-center justify-center gap-2 px-6 py-3 bg-red-50 text-red-700 font-semibold rounded-lg border border-red-200 hover:bg-red-100 transition-colors"
              >
                <Pause className="w-5 h-5" />
                Stop
              </button>
            ) : (
              <button
                onClick={startCrawl}
                className="flex items-center justify-center gap-2 px-6 py-3 bg-primary text-white font-semibold rounded-lg hover:bg-blue-600 shadow-md shadow-blue-200 transition-all hover:scale-[1.02]"
              >
                <Play className="w-5 h-5" />
                Start Crawl
              </button>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Note: This tool uses a public CORS proxy to fetch pages. It works best on small-to-medium sites.
            JavaScript-rendered content support is limited by the proxy.
          </p>
        </section>

        {/* Progress & Stats */}
        {(status !== CrawlStatus.IDLE || stats.pagesCrawled > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {/* Stats Cards */}
            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center gap-3 mb-2">
                <RefreshCw className={`w-5 h-5 text-blue-500 ${status === CrawlStatus.CRAWLING ? 'animate-spin' : ''}`} />
                <h3 className="font-semibold text-slate-700">Pages Crawled</h3>
              </div>
              <p className="text-3xl font-bold text-slate-900">{stats.pagesCrawled}</p>
              <p className="text-sm text-slate-500 mt-1">Queue: {stats.queueSize}</p>
            </div>

            <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm">
              <div className="flex items-center gap-3 mb-2">
                <FileWarning className="w-5 h-5 text-orange-500" />
                <h3 className="font-semibold text-slate-700">Orphans Found</h3>
              </div>
              <p className="text-3xl font-bold text-slate-900">{stats.orphansFound}</p>
              <p className="text-sm text-slate-500 mt-1">Zero inbound links</p>
            </div>

             <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex flex-col justify-between">
              <div>
                <div className="flex items-center gap-3 mb-2">
                   <Bot className="w-5 h-5 text-purple-500" />
                   <h3 className="font-semibold text-slate-700">AI Analysis</h3>
                </div>
                <p className="text-sm text-slate-500">Get insights on your site structure.</p>
              </div>
               <button 
                onClick={analyzeWithGemini}
                disabled={isAnalyzing || stats.pagesCrawled === 0}
                className="mt-3 w-full py-2 bg-purple-50 text-purple-700 text-sm font-medium rounded hover:bg-purple-100 disabled:opacity-50 transition-colors"
               >
                 {isAnalyzing ? 'Analyzing...' : 'Analyze Findings'}
               </button>
            </div>
          </div>
        )}

        {/* Console Log */}
        {status !== CrawlStatus.IDLE && (
          <section className="bg-slate-900 text-slate-200 p-4 rounded-xl shadow-inner font-mono text-sm max-h-48 overflow-y-auto scrollbar-hide">
             {logs.map((log) => (
               <div key={log.id} className={`mb-1 ${
                 log.type === 'error' ? 'text-red-400' : 
                 log.type === 'success' ? 'text-green-400' : 
                 log.type === 'warning' ? 'text-yellow-400' : 'text-slate-300'
               }`}>
                 <span className="opacity-50 mr-2">[{new Date(log.timestamp).toLocaleTimeString()}]</span>
                 {log.message}
               </div>
             ))}
             {status === CrawlStatus.CRAWLING && (
               <div className="animate-pulse text-slate-500">_</div>
             )}
          </section>
        )}

        {/* Main Content Area */}
        {stats.pagesCrawled > 0 && (
          <div className="space-y-6">
            
            {/* AI Analysis Result */}
            {aiAnalysis && (
              <div className="bg-gradient-to-br from-purple-50 to-white p-6 rounded-xl border border-purple-100 shadow-sm">
                <div className="flex items-center gap-2 mb-4">
                  <Bot className="w-6 h-6 text-purple-600" />
                  <h3 className="text-lg font-bold text-purple-900">Gemini Insights</h3>
                </div>
                <div className="prose prose-sm prose-purple max-w-none text-slate-700 whitespace-pre-line">
                  {aiAnalysis}
                </div>
              </div>
            )}

            {/* Results Tabs */}
            <div className="flex space-x-1 bg-slate-200 p-1 rounded-lg w-fit">
              {(['orphans', 'broken', 'all'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className={`px-4 py-2 text-sm font-medium rounded-md transition-all ${
                    activeTab === tab 
                      ? 'bg-white text-slate-900 shadow-sm' 
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-300/50'
                  }`}
                >
                  {tab === 'orphans' && 'Orphans'}
                  {tab === 'broken' && 'Broken Links'}
                  {tab === 'all' && 'All Pages'}
                </button>
              ))}
            </div>

            <ResultsTable pages={pagesRef.current} filter={activeTab} />
          </div>
        )}
      </main>
    </div>
  );
}

export default App;