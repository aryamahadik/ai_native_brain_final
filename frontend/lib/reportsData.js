/** Reports — static category topics for the (optional) Reports subnav rail.
 *  The report DATA is now live: reports are per-initiative and fetched via lib/reportsApi.js
 *  (getReport / regenerateReport / downloadReportPdf) + lib/initiativesApi (listInitiatives).
 *  The old mock REPORTS / REPORT_AUTHORS arrays were removed when the feature went live. */

export const REPORT_TOPICS = [
  { id: 'all', icon: 'i-chart', label: 'All reports' },
  { id: 'reliability', icon: 'i-bolt', label: 'Reliability' },
  { id: 'growth', icon: 'i-rocket', label: 'Growth' },
  { id: 'quality', icon: 'i-sliders', label: 'Quality' },
];
