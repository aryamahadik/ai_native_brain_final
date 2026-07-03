// atmos-ui — the shared Atmosphor React component library (design-contract).
// Built one component at a time; screens compose from here. See
// design-contract/HANDOVER.md + react-conversion-plan.md.
//
// UNIT 1 — Foundation (tokens/scoped-CSS wired in layout.js):
export { AtmosProvider, useAtmos, useToast } from './AtmosProvider';
export { default as AtmosRoot } from './AtmosRoot';
export { default as Icon, ATMOS_ICONS } from './Icon';
export { positionAnchored, readZoom } from './overlayPosition';

// Primitives:
export { default as Button } from './primitives/Button';
export { default as IconButton } from './primitives/IconButton';
export { default as Chip } from './primitives/Chip';
export { default as SegmentedControl } from './primitives/SegmentedControl';
export { default as Badge } from './primitives/Badge';
export { StatusPill, PillFlag, Label, TaskChip } from './primitives/Pills';
export { Field, Input, Textarea, Search } from './primitives/Input';
export { default as Switch } from './primitives/Switch';
export { default as Checkbox } from './primitives/Checkbox';
export { default as Avatar, AvatarStack, avColor, initials } from './primitives/Avatar';
export { default as BrandLogo, domainFor } from './primitives/BrandLogo';
export { default as FileBadge } from './primitives/FileBadge';
export { default as Presence } from './primitives/Presence';
export { default as Select } from './primitives/Select';

// Overlays:
export { Menu, useMenu } from './overlays/Menu';
export { default as Modal, useModal } from './overlays/Modal';
export { default as Drawer, useDrawer } from './overlays/Drawer';
export { useDatePicker } from './overlays/DatePicker';
export { usePersonCard, PersonClickHandler } from './overlays/PersonCard';
export { default as FileViewer, useFileViewer } from './overlays/FileViewer';
export { default as Tooltip } from './overlays/Tooltip';

// Data viz instruments (SVG, from ui.js):
export { default as Gauge } from './data/Gauge';
export { default as Ring } from './data/Ring';
export { default as Bars } from './data/Bars';
export { default as Spark } from './data/Spark';
export { default as Ladder } from './data/Ladder';
export { default as KPIs, KPI, Delta } from './data/KPIs';
export { default as Cluster, ClusterList } from './data/Cluster';

// Surfaces:
export { default as Card, Tile, TileGrid } from './surfaces/Card';
export { default as MergedList } from './surfaces/MergedList';
export { default as DrailCard, DrailSection } from './surfaces/DrailCard';
export { default as ExpandableRow } from './surfaces/ExpandableRow';
export { default as AttachmentRow } from './surfaces/AttachmentRow';

// Tables:
export { default as Table, ActTable } from './data/Table';

// Nav:
export { default as Tabs } from './nav/Tabs';
export { PhaseNav, StepRail } from './nav/Steppers';
export { default as SettingsNav } from './nav/SettingsNav';
export { default as Metastrip } from './nav/Metastrip';
export { default as Breadcrumb } from './nav/Breadcrumb';
export { default as Subnav, SubnavShell, SubnavGroup, SubItem } from './nav/Subnav';
export { default as AppShell, Sidebar, NavGroup, NavItem, Brand, Account, Topbar } from './nav/AppShell';

// States:
export { EmptyState, Thinking, Spinner, Skeleton } from './states/States';
