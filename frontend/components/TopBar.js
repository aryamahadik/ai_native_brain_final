'use client';

import './TopBar.css';

// Fixed top navbar for the content/section pages: a global command search on the left + a model
// badge, quick-add and account controls on the right. UI only for now (search/controls are not
// wired yet). A precise COHERE hairline command bar.
export default function TopBar() {
  return (
    <header className="topbar">
      <div className="topbar-lead">
        <span className="topbar-eyebrow eyebrow">Command</span>
        <div className="topbar-search">
          <svg className="ic" aria-hidden="true"><use href="#i-search" /></svg>
          <input
            type="text"
            placeholder="Search initiatives, signals, internal data…"
            aria-label="Search"
          />
          <span className="topbar-kbd">⌘K</span>
        </div>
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
