import React, { useMemo, useState } from 'react';
import { PageNode } from '../types';
import { Download, ExternalLink, ArrowUpDown } from 'lucide-react';

interface ResultsTableProps {
  pages: Map<string, PageNode>;
  filter: 'all' | 'orphans' | 'broken';
}

export const ResultsTable: React.FC<ResultsTableProps> = ({ pages, filter }) => {
  const [sortField, setSortField] = useState<'url' | 'outbound' | 'inbound'>('inbound');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  const filteredData = useMemo(() => {
    // Explicitly cast to PageNode[] to fix TS 'unknown' inference on map values
    const nodes = Array.from(pages.values()) as PageNode[];
    const all = nodes.filter(p => !p.isExternal);
    
    switch (filter) {
      case 'orphans':
        // Show pages with 0 inbound links (except the root/seeds usually, but here strict 0)
        return all.filter(p => p.inboundLinks === 0);
      case 'broken':
        // Status 0 or > 400
        return all.filter(p => typeof p.status === 'number' && (p.status === 0 || p.status >= 400));
      default:
        return all;
    }
  }, [pages, filter]);

  const sortedData = useMemo(() => {
    return [...filteredData].sort((a, b) => {
      let valA: any = a.url;
      let valB: any = b.url;

      if (sortField === 'outbound') {
        valA = a.outboundLinks.length;
        valB = b.outboundLinks.length;
      } else if (sortField === 'inbound') {
        valA = a.inboundLinks;
        valB = b.inboundLinks;
      }

      if (valA < valB) return sortDirection === 'asc' ? -1 : 1;
      if (valA > valB) return sortDirection === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filteredData, sortField, sortDirection]);

  const handleSort = (field: 'url' | 'outbound' | 'inbound') => {
    if (sortField === field) {
      setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const downloadCSV = () => {
    const headers = ["Page URL", "Inbound Links", "Outbound Links Count", "Status"];
    const rows = sortedData.map(p => [
      p.url,
      p.inboundLinks.toString(),
      p.outboundLinks.length.toString(),
      p.status.toString()
    ]);
    
    const csvContent = [
      headers.join(','),
      ...rows.map(row => row.map(cell => `"${cell}"`).join(',')) // Quote cells
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `crawl_report_${filter}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (filteredData.length === 0) {
    return (
      <div className="p-8 text-center text-slate-500 bg-white rounded-lg border border-slate-200">
        No pages found matching this filter.
      </div>
    );
  }

  return (
    <div className="bg-white rounded-lg shadow-sm border border-slate-200 overflow-hidden">
      <div className="p-4 border-b border-slate-200 flex justify-between items-center bg-slate-50">
        <h3 className="font-semibold text-slate-700">
          {filter === 'all' && 'All Pages'}
          {filter === 'orphans' && 'Orphaned Pages (Zero Inbound Links)'}
          {filter === 'broken' && 'Broken / Unreachable Pages'}
          <span className="ml-2 text-sm font-normal text-slate-500">({filteredData.length})</span>
        </h3>
        <button 
          onClick={downloadCSV}
          className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-white bg-green-600 rounded hover:bg-green-700 transition-colors"
        >
          <Download className="w-4 h-4" />
          Export CSV
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm text-slate-600">
          <thead className="bg-slate-50 text-xs uppercase font-semibold text-slate-500">
            <tr>
              <th className="px-6 py-3 cursor-pointer hover:bg-slate-100" onClick={() => handleSort('url')}>
                <div className="flex items-center gap-1">Page URL <ArrowUpDown className="w-3 h-3" /></div>
              </th>
              <th className="px-6 py-3 cursor-pointer hover:bg-slate-100 text-center w-32" onClick={() => handleSort('inbound')}>
                 <div className="flex items-center justify-center gap-1">Inbound <ArrowUpDown className="w-3 h-3" /></div>
              </th>
              <th className="px-6 py-3 cursor-pointer hover:bg-slate-100 text-center w-32" onClick={() => handleSort('outbound')}>
                 <div className="flex items-center justify-center gap-1">Outbound <ArrowUpDown className="w-3 h-3" /></div>
              </th>
              <th className="px-6 py-3 text-center w-24">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sortedData.map((page) => (
              <tr key={page.url} className="hover:bg-slate-50">
                <td className="px-6 py-3 font-medium text-slate-800 break-all">
                  <a href={page.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 hover:text-primary hover:underline">
                    {page.url}
                    <ExternalLink className="w-3 h-3 opacity-50" />
                  </a>
                </td>
                <td className="px-6 py-3 text-center">
                  <span className={`inline-flex items-center justify-center px-2 py-1 rounded-full text-xs font-bold ${page.inboundLinks === 0 ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'}`}>
                    {page.inboundLinks}
                  </span>
                </td>
                <td className="px-6 py-3 text-center">
                  {page.outboundLinks.length}
                </td>
                <td className="px-6 py-3 text-center">
                   <span className={`inline-flex items-center justify-center px-2 py-1 rounded text-xs font-medium ${
                     page.status === 200 ? 'bg-green-100 text-green-700' : 
                     (page.status === 'pending' ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-700')
                   }`}>
                    {page.status}
                   </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};