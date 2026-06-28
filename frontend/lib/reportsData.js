/** Mock cited-synthesis reports (frontend_map parity until a reports API exists). */

export const REPORT_AUTHORS = {
  al: { name: 'Alex Lane', avatar: 'a7', email: 'alex@company.com' },
  jm: { name: 'Jordan Miles', avatar: 'b2', email: 'jordan@company.com' },
  sl: { name: 'Sofia Lin', avatar: 'c4', email: 'sofia@company.com' },
  pk: { name: 'Priya Kumar', avatar: 'd1', email: 'priya@company.com' },
  ng: { name: 'Nina Gupta', avatar: 'e8', email: 'nina@company.com' },
};

export const REPORTS = [
  { id: 'r1', title: 'Q3 checkout reliability review', conf: 7.4, by: 'al', when: 'Today · 14:20', size: '1.2 MB', kind: 'pdf', cat: 'reliability' },
  { id: 'r2', title: 'Involuntary churn root-cause', conf: 6.2, by: 'jm', when: 'Yesterday', size: '880 KB', kind: 'pdf', cat: 'growth' },
  { id: 'r3', title: 'SOC-2 control-gap assessment', conf: 8.1, by: 'sl', when: '3d ago', size: '2.0 MB', kind: 'pdf', cat: 'compliance' },
  { id: 'r4', title: 'Mobile activation funnel teardown', conf: 5.6, by: 'pk', when: '5d ago', size: '1.5 MB', kind: 'pdf', cat: 'growth' },
  { id: 'r5', title: 'Stripe dunning experiment readout', conf: 7.0, by: 'jm', when: '1w ago', size: '640 KB', kind: 'pdf', cat: 'growth' },
  { id: 'r6', title: 'Cart API latency post-mortem', conf: 6.8, by: 'ng', when: '2w ago', size: '910 KB', kind: 'pdf', cat: 'reliability' },
];

export const REPORT_TOPICS = [
  { id: 'all', icon: 'i-chart', label: 'All reports' },
  { id: 'reliability', icon: 'i-bolt', label: 'Reliability' },
  { id: 'growth', icon: 'i-rocket', label: 'Growth' },
  { id: 'compliance', icon: 'i-sliders', label: 'Compliance' },
];

export function confClass(c) {
  if (c >= 7) return 'rp-conf--ready';
  if (c < 5) return 'rp-conf--low';
  return '';
}
