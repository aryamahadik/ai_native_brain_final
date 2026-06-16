'use client';

import './TopBar.css';

// Fixed top navbar for the content/section pages: a global search bar on the left + quick-add
// and account controls on the right. UI only for now (search/controls are not wired yet).
export default function TopBar() {
  return (
    <header className="topbar">
      <div className="topbar-search">
        <svg className="ic" aria-hidden="true"><use href="#i-search" /></svg>
        <input
          type="text"
          placeholder="Search initiatives, signals, internal data…"
          aria-label="Search"
        />
        <span className="topbar-kbd">⌘K</span>
      </div>

      <div className="topbar-actions">
        <button className="topbar-quickadd" type="button">
          <svg className="ic" aria-hidden="true"><use href="#i-plus" /></svg>
          <span>Quick add</span>
        </button>
        <button className="topbar-iconbtn" type="button" aria-label="Notifications">
          <svg className="ic" aria-hidden="true"><use href="#i-bell" /></svg>
        </button>
      </div>
    </header>
  );
}
