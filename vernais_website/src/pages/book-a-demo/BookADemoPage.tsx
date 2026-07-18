import { useMemo, useState } from 'react';
import { SiteNav } from '@/components/SiteNav/SiteNav';
import { Footer } from '@/components/Footer/Footer';
import { useBodyBackground } from '@/lib/useBodyBackground';
import './book-a-demo.css';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** 30-minute slots, 9:00 to 16:30, lunch hour skipped. */
const TIME_SLOTS = [
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '13:00',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '16:00',
  '16:30',
];

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function isWeekend(d: Date): boolean {
  const day = d.getDay();
  return day === 0 || day === 6;
}

function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${m.toString().padStart(2, '0')} ${period}`;
}

function formatDateLong(d: Date): string {
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The backend that records the booking + sends the confirmation/invite. Overridable per env.
const API_BASE = import.meta.env.VITE_API_BASE ?? 'http://localhost:8000';

/** Book a demo — /book-a-demo · pick a date + time, three fields, done. */
export function BookADemoPage() {
  useBodyBackground('#000000');

  const today = useMemo(() => startOfDay(new Date()), []);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth());

  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');

  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);

  const firstOfMonth = new Date(viewYear, viewMonth, 1);
  const leadingBlanks = firstOfMonth.getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  const atCurrentMonth = viewYear === today.getFullYear() && viewMonth === today.getMonth();
  const canGoPrev = !atCurrentMonth;

  const goPrev = () => {
    if (!canGoPrev) return;
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNext = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const selectDay = (day: number) => {
    const d = new Date(viewYear, viewMonth, day);
    if (d < today || isWeekend(d)) return;
    setSelectedDate(d);
    setSelectedTime(null);
  };

  const isSameDay = (a: Date | null, b: Date) =>
    !!a &&
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  const emailValid = EMAIL_RE.test(email.trim());
  const canSubmit =
    !!selectedDate && !!selectedTime && name.trim() !== '' && company.trim() !== '' && emailValid;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate || !selectedTime) {
      setError('Please pick a date and a time.');
      return;
    }
    if (!name.trim() || !company.trim()) {
      setError('Please add your name and company.');
      return;
    }
    if (!emailValid) {
      setError('Please enter a valid work email.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      // Combine the picked date + time into an absolute instant so the calendar invite localizes for
      // everyone; also send the exact human string the user saw, for the email copy.
      const start = new Date(selectedDate);
      const [h, m] = selectedTime.split(':').map(Number);
      start.setHours(h, m, 0, 0);
      const res = await fetch(`${API_BASE}/api/demo/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          company: company.trim(),
          email: email.trim(),
          start_iso: start.toISOString(),
          when_display: `${formatDateLong(selectedDate)} at ${formatTime(selectedTime)}`,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.detail || 'Something went wrong. Please email sales@atmosphor.com.');
        return;
      }
      setSubmitted(true);
    } catch {
      setError('Could not reach the server. Please try again, or email sales@atmosphor.com.');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setSelectedDate(null);
    setSelectedTime(null);
    setName('');
    setCompany('');
    setEmail('');
    setError('');
    setSubmitted(false);
  };

  return (
    <>
      <SiteNav />
      <div className="book-a-demo-root">
        {/* ===== Hero banner ===== */}
        <section className="book-a-demo-hero" id="top">
          <div className="book-a-demo-hero-glow" aria-hidden="true" />
          <div className="book-a-demo-hero-vignette" aria-hidden="true" />
          <div className="book-a-demo-container book-a-demo-hero-grid">
            <div className="book-a-demo-hero-copy">
              <p className="book-a-demo-eyebrow book-a-demo-eyebrow--light book-a-demo-hero-eyebrow">
                Book a demo
              </p>
              <h1 className="book-a-demo-h1">Pick a time that works for you.</h1>
              <p className="book-a-demo-hero-sub">
                A 30-minute guided walkthrough on your own data.
              </p>
            </div>
          </div>
        </section>

        {/* ===== Booking section ===== */}
        <section className="book-a-demo-book" id="request">
          <div className="book-a-demo-container">
            {submitted && selectedDate && selectedTime ? (
              /* ---- Confirmation, framed like the site's cards ---- */
              <div className="bd-cell bd-cell--confirm">
                <div className="bd-confirm">
                  <div className="bd-confirm-check" aria-hidden="true">
                    &#10003;
                  </div>
                  <h2 className="book-a-demo-h2">You&rsquo;re booked.</h2>
                  <p className="book-a-demo-sub">
                    We&rsquo;ll send a calendar invite and a short prep note to{' '}
                    <b>{email.trim()}</b>.
                  </p>
                  <div className="bd-receipt bd-confirm-receipt">
                    <div>
                      <span className="book-a-demo-rk">When</span>
                      <span className="book-a-demo-rv">
                        {formatDateLong(selectedDate)} &middot; {formatTime(selectedTime)}
                      </span>
                    </div>
                    <div>
                      <span className="book-a-demo-rk">Who</span>
                      <span className="book-a-demo-rv">
                        {name.trim()} &middot; {company.trim()}
                      </span>
                    </div>
                    <div>
                      <span className="book-a-demo-rk">Format</span>
                      <span className="book-a-demo-raccent">30 min &middot; live, your data</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="book-a-demo-btn book-a-demo-btn--outline"
                    onClick={reset}
                  >
                    Book another time
                  </button>
                </div>
              </div>
            ) : (
              /* ---- Two-column: editorial rail + framed booking card ---- */
              <div className="bd-layout">
                <div className="bd-rail">
                  <p className="book-a-demo-eyebrow">Schedule</p>
                  <h2 className="book-a-demo-h2">
                    Pick a time.{' '}
                    <span className="book-a-demo-muted">We&rsquo;ll bring your data.</span>
                  </h2>
                  <p className="book-a-demo-sub">
                    Thirty minutes, live on your own tools. Three details and you&rsquo;re on the
                    calendar.
                  </p>
                  <ul className="book-a-demo-list bd-rail-list">
                    <li>
                      <b>The Investigator</b> answering a real question, cited to source.
                    </li>
                    <li>
                      Your stack connected and your <b>Company Brain</b> queried live.
                    </li>
                    <li>Pricing and rollout for your team. No slides.</li>
                  </ul>
                  <div className="bd-receipt">
                    <div>
                      <span className="book-a-demo-rk">Duration</span>
                      <span className="book-a-demo-rv">30 minutes</span>
                    </div>
                    <div>
                      <span className="book-a-demo-rk">Format</span>
                      <span className="book-a-demo-rv">Live &middot; your data</span>
                    </div>
                    <div>
                      <span className="book-a-demo-rk">Slides</span>
                      <span className="book-a-demo-rv">None</span>
                    </div>
                    <div>
                      <span className="book-a-demo-rk">You leave with</span>
                      <span className="book-a-demo-raccent">A cited answer</span>
                    </div>
                  </div>
                </div>

                <div className="bd-cell">
                  <div className="bd-card">
                    <div className="bd-card-head">
                      <span className="bd-card-title">Choose a date &amp; time</span>
                      <span className="bd-card-chip">30 MIN</span>
                    </div>

                    <div className="bd-grid">
                      {/* Calendar */}
                      <div className="bd-cal">
                        <div className="bd-cal-top">
                          <span className="bd-cal-month">
                            {MONTHS[viewMonth]} {viewYear}
                          </span>
                          <div className="bd-nav">
                            <button
                              type="button"
                              className="bd-nav-btn"
                              onClick={goPrev}
                              disabled={!canGoPrev}
                              aria-label="Previous month"
                            >
                              &#8249;
                            </button>
                            <button
                              type="button"
                              className="bd-nav-btn"
                              onClick={goNext}
                              aria-label="Next month"
                            >
                              &#8250;
                            </button>
                          </div>
                        </div>

                        <div className="bd-week" aria-hidden="true">
                          {WEEKDAYS.map((w) => (
                            <span key={w}>{w}</span>
                          ))}
                        </div>

                        <div className="bd-days" role="grid">
                          {Array.from({ length: leadingBlanks }).map((_, i) => (
                            <span key={`blank-${i}`} className="bd-day-blank" />
                          ))}
                          {Array.from({ length: daysInMonth }).map((_, i) => {
                            const day = i + 1;
                            const d = new Date(viewYear, viewMonth, day);
                            const disabled = d < today || isWeekend(d);
                            const selected = isSameDay(selectedDate, d);
                            const isToday = isSameDay(today, d);
                            return (
                              <button
                                key={day}
                                type="button"
                                className={
                                  'bd-day' +
                                  (selected ? ' is-selected' : '') +
                                  (isToday ? ' is-today' : '')
                                }
                                onClick={() => selectDay(day)}
                                disabled={disabled}
                                aria-pressed={selected}
                              >
                                {day}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Time slots / empty-state guide */}
                      <div className="bd-slots">
                        {selectedDate ? (
                          <>
                            <p className="bd-slots-title">{formatDateLong(selectedDate)}</p>
                            <div className="bd-slot-list">
                              {TIME_SLOTS.map((t) => (
                                <button
                                  key={t}
                                  type="button"
                                  className={'bd-slot' + (selectedTime === t ? ' is-selected' : '')}
                                  onClick={() => setSelectedTime(t)}
                                  aria-pressed={selectedTime === t}
                                >
                                  {formatTime(t)}
                                </button>
                              ))}
                            </div>
                          </>
                        ) : (
                          <div className="bd-guide">
                            <p className="bd-slots-title">Three steps</p>
                            <ol className="bd-steps">
                              <li className="is-next">
                                <span>1</span>Pick a day
                              </li>
                              <li>
                                <span>2</span>Choose a time
                              </li>
                              <li>
                                <span>3</span>Add three details
                              </li>
                            </ol>
                            <p className="bd-slots-empty">Weekdays, 9:00 to 16:30 your time.</p>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Details */}
                    <form className="bd-details" onSubmit={handleSubmit}>
                      <div className="bd-details-grid">
                        <label className="book-a-demo-field">
                          <span className="book-a-demo-field-label">Name</span>
                          <input
                            className="book-a-demo-input"
                            type="text"
                            name="name"
                            autoComplete="name"
                            placeholder="Your name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                          />
                        </label>
                        <label className="book-a-demo-field">
                          <span className="book-a-demo-field-label">Company name</span>
                          <input
                            className="book-a-demo-input"
                            type="text"
                            name="company"
                            autoComplete="organization"
                            placeholder="Your company"
                            value={company}
                            onChange={(e) => setCompany(e.target.value)}
                          />
                        </label>
                        <label className="book-a-demo-field">
                          <span className="book-a-demo-field-label">Email</span>
                          <input
                            className="book-a-demo-input"
                            type="email"
                            name="email"
                            autoComplete="email"
                            placeholder="you@company.com"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                          />
                        </label>
                      </div>

                      {error && <p className="bd-error">{error}</p>}

                      <div className="bd-foot">
                        <p
                          className={
                            'bd-summary' + (selectedDate && selectedTime ? '' : ' bd-summary-empty')
                          }
                        >
                          {selectedDate && selectedTime ? (
                            <>
                              <b>{formatDateLong(selectedDate)}</b> at{' '}
                              <b>{formatTime(selectedTime)}</b>
                            </>
                          ) : (
                            'Pick a date and time to continue.'
                          )}
                        </p>
                        <button
                          type="submit"
                          className="book-a-demo-btn book-a-demo-btn--blue bd-submit"
                          disabled={!canSubmit || busy}
                        >
                          {busy ? 'Booking' : 'Confirm booking'}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              </div>
            )}

            <p className="bd-alt">
              Prefer email? <a href="mailto:sales@atmosphor.com">sales@atmosphor.com</a>
              <span className="bd-sep">&middot;</span> No sales pressure, ever.
            </p>
          </div>
        </section>
      </div>
      <Footer />
    </>
  );
}
