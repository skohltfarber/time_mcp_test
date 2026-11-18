import { useEffect, useRef, useState } from "react";

const API = import.meta.env.VITE_API_URL || "";
const WORLD_CLOCK = "https://worldclock.pro/mcp";
const SOURCE = API ? "on World Clock Pro" : "in this browser’s time zone data";
const SAMPLE_WINDOW = { start: "04:00", end: "00:00" };

const PLACES = [
  { city: "London", timezone: "Europe/London" },
  { city: "Dublin", timezone: "Europe/Dublin" },
  { city: "Lisbon", timezone: "Europe/Lisbon" },
  { city: "Paris", timezone: "Europe/Paris" },
  { city: "Berlin", timezone: "Europe/Berlin" },
  { city: "Madrid", timezone: "Europe/Madrid" },
  { city: "Rome", timezone: "Europe/Rome" },
  { city: "Amsterdam", timezone: "Europe/Amsterdam" },
  { city: "Brussels", timezone: "Europe/Brussels" },
  { city: "Vienna", timezone: "Europe/Vienna" },
  { city: "Prague", timezone: "Europe/Prague" },
  { city: "Warsaw", timezone: "Europe/Warsaw" },
  { city: "Budapest", timezone: "Europe/Budapest" },
  { city: "Stockholm", timezone: "Europe/Stockholm" },
  { city: "Copenhagen", timezone: "Europe/Copenhagen" },
  { city: "Oslo", timezone: "Europe/Oslo" },
  { city: "Zurich", timezone: "Europe/Zurich" },
  { city: "Athens", timezone: "Europe/Athens" },
  { city: "Helsinki", timezone: "Europe/Helsinki" },
  { city: "Bucharest", timezone: "Europe/Bucharest" },
  { city: "New York", timezone: "America/New_York" },
];

let inflight = null;
let lineKey = 0;

function minutes(value) {
  const [hour, minute, second = "0"] = value.split(":");
  return Number(hour) * 60 + Number(minute) + Number(second) / 60;
}

function isOpen(localTime, start, end) {
  const local = minutes(localTime);
  const openStart = minutes(start);
  const openEnd = minutes(end);
  return openEnd <= openStart ? local >= openStart || local < openEnd : local >= openStart && local < openEnd;
}

function formatWindowTime(hhmm) {
  const [hour, minute] = hhmm.split(":").map(Number);
  const suffix = hour >= 12 ? "PM" : "AM";
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function formatGmt(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso)).replace(/\s+/g, " ").trim();
}

function decisionLine({ city, time12, abbreviation, isDST, gmt, open, lockedUntil }) {
  const saving = isDST ? "daylight saving time" : "not daylight saving time";
  const when = `${city} ${time12} ${abbreviation}, ${saving} (GMT ${gmt})`;
  if (open) return `${when}. Execute the service call.`;
  return `${when}. Do not execute the service call. Locked out until ${lockedUntil} local.`;
}

function zoneParts(timezone, date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function offsetMinutes(timezone, date) {
  const p = zoneParts(timezone, date);
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((wall - date.getTime()) / 60000);
}

function zoneLabel(timezone, date, style) {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: style })
    .formatToParts(date)
    .find((part) => part.type === "timeZoneName").value;
}

// worldclock.pro sends no Access-Control-Allow-Origin, so the static page answers
// get_current_time from the browser's IANA data with the fields World Clock Pro returns.
function getCurrentTime({ locations }) {
  const now = new Date();
  return locations.map(({ timezone }) => {
    const p = zoneParts(timezone, now);
    const offset = offsetMinutes(timezone, now);
    const year = Number(p.year);
    const standard = Math.min(
      offsetMinutes(timezone, new Date(Date.UTC(year, 0, 1))),
      offsetMinutes(timezone, new Date(Date.UTC(year, 6, 1))),
    );
    const span = Math.abs(offset);
    const sign = offset < 0 ? "-" : "+";
    const hour = Number(p.hour);
    const date = `${p.year}-${p.month}-${p.day}`;
    const time = `${p.hour}:${p.minute}:${p.second}`;
    return {
      timezone,
      iso: `${date}T${time}${sign}${String(Math.floor(span / 60)).padStart(2, "0")}:${String(span % 60).padStart(2, "0")}`,
      date,
      time,
      time12: `${hour % 12 || 12}:${p.minute} ${hour >= 12 ? "PM" : "AM"}`,
      utcOffsetMinutes: offset,
      abbreviation: zoneLabel(timezone, now, "short"),
      zoneName: zoneLabel(timezone, now, "long"),
      isDST: offset > standard,
    };
  });
}

function placesByZone(places, timezones) {
  const byZone = new Map(places.map((place) => [place.timezone, place]));
  const missing = timezones.filter((timezone) => !byZone.has(timezone));
  if (missing.length) throw new Error(`get_current_time did not return ${missing.join(", ")}.`);
  return byZone;
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(text || `HTTP ${response.status}`);
  return JSON.parse(text);
}

async function readZones(timezones) {
  const locations = timezones.map((timezone) => ({ timezone }));
  if (!API) return placesByZone(getCurrentTime({ locations }), timezones);
  const payload = await postJson(`${API}/tools/get_current_time`, { locations });
  return placesByZone(JSON.parse(payload.result.content[0].text), timezones);
}

function describe(city, place, settings) {
  const open = isOpen(place.time, settings.start, settings.end);
  const gmt = formatGmt(place.iso);
  return {
    key: ++lineKey,
    city,
    timezone: place.timezone,
    place,
    gmt,
    open,
    text: decisionLine({
      city,
      time12: place.time12,
      abbreviation: place.abbreviation,
      isDST: place.isDST,
      gmt,
      open,
      lockedUntil: formatWindowTime(settings.start),
    }),
  };
}

function checkZones(entries) {
  return readZones(entries.map((entry) => entry.timezone)).then((byZone) => {
    const lines = entries.map((entry) => describe(entry.city, byZone.get(entry.timezone), SAMPLE_WINDOW));
    return { settings: SAMPLE_WINDOW, lines };
  });
}

export default function App() {
  const [timezone, setTimezone] = useState("America/New_York");
  const [settings, setSettings] = useState(SAMPLE_WINDOW);
  const [focus, setFocus] = useState(null);
  const [log, setLog] = useState([]);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(true);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);

  function showToast(next) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ ...next, id: Date.now() });
    toastTimer.current = setTimeout(() => setToast(null), 8000);
  }

  function remember(nextSettings, lines, selectedTimezone) {
    setSettings(nextSettings);
    setLog((current) => [...lines, ...current]);
    const focusLine = lines.find((line) => line.timezone === selectedTimezone) || lines[0];
    setFocus(focusLine);
    return focusLine;
  }

  async function checkSelected() {
    const entry = PLACES.find((place) => place.timezone === timezone);
    setChecking(true);
    setError("");
    showToast({
      tone: "pending",
      title: "Testing local time",
      message: `Looking up ${entry.city} ${SOURCE}.`,
    });
    try {
      const { settings: nextSettings, lines } = await checkZones([entry]);
      const focusLine = remember(nextSettings, lines, entry.timezone);
      showToast({
        tone: focusLine.open ? "execute" : "locked",
        title: focusLine.open ? "Execute the service call" : "Do not execute the service call",
        message: focusLine.text,
      });
    } catch (caught) {
      setError(caught.message);
      showToast({ tone: "locked", title: "Time check failed", message: caught.message });
    } finally {
      setChecking(false);
    }
  }

  async function checkAll() {
    setChecking(true);
    setError("");
    showToast({
      tone: "pending",
      title: "Testing local time",
      message: `Looking up every city ${SOURCE}.`,
    });
    try {
      const { settings: nextSettings, lines } = await checkZones(PLACES);
      remember(nextSettings, lines, timezone);
      const allowed = lines.filter((line) => line.open).length;
      showToast({
        tone: allowed === lines.length ? "execute" : allowed === 0 ? "locked" : "pending",
        title: "Time check finished",
        message: `${lines.length} cities. Execute the service call at ${allowed}. Do not execute at ${lines.length - allowed}.`,
      });
    } catch (caught) {
      setError(caught.message);
      showToast({ tone: "locked", title: "Time check failed", message: caught.message });
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    let active = true;
    const entry = PLACES.find((place) => place.timezone === "America/New_York");
    if (!inflight) inflight = checkZones([entry]);
    inflight
      .then(({ settings: nextSettings, lines }) => {
        if (!active) return;
        setSettings(nextSettings);
        setLog((current) => [...lines, ...current]);
        setFocus(lines[0]);
        showToast({
          tone: lines[0].open ? "execute" : "locked",
          title: lines[0].open ? "Execute the service call" : "Do not execute the service call",
          message: lines[0].text,
        });
      })
      .catch((caught) => {
        if (active) setError(caught.message);
      })
      .finally(() => {
        inflight = null;
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main>
      <header>
        <p className="service">World Clock Pro</p>
        <h1>Is the service call allowed?</h1>
        <p className="lede">
          Pick a city and see whether a backend service call is allowed right now. The decision uses that city’s local time. Servers that calculate from GMT can read the same instant in the log line.
        </p>
        {API ? (
          <p>
            Each check is one get_current_time call to World Clock Pro at{" "}
            <a href={WORLD_CLOCK}>{WORLD_CLOCK}</a>
            {" "}for the city’s IANA zone, forwarded by the API at {API}. City names are not searched.
          </p>
        ) : (
          <p>
            Each check is one get_current_time call for the city’s IANA zone, answered in this browser with the same fields World Clock Pro returns. City names are not searched. This page does not call World Clock Pro or localhost.
          </p>
        )}
      </header>

      <section>
        <h2>Current window</h2>
        <p>
          Open from 4:00 AM inclusive until midnight exclusive in the city’s local time. Before 4:00 AM the call is locked out.
        </p>
        <p>The start and end come from the sample settings (the JSON stand-in).</p>
        <p className="window-values">
          Current window: <strong>{settings.start}</strong> to <strong>{settings.end}</strong>
        </p>
      </section>

      <section className="primary-panel">
        <h2>City</h2>
        <label htmlFor="city">City and timezone</label>
        <select id="city" value={timezone} onChange={(event) => setTimezone(event.target.value)}>
          {PLACES.map((place) => (
            <option key={place.timezone} value={place.timezone}>
              {place.city} — {place.timezone}
            </option>
          ))}
        </select>
        <div className="row">
          <button className="primary" onClick={checkSelected} disabled={checking}>
            {checking ? "Checking…" : "Check this city"}
          </button>
          <button className="secondary" onClick={checkAll} disabled={checking}>
            Check all cities
          </button>
        </div>
        {error ? <p className="err">{error}</p> : null}
        {focus ? (
          <dl className="facts">
            <div>
              <dt>City</dt>
              <dd>{focus.city}</dd>
            </div>
            <div>
              <dt>Local time</dt>
              <dd>{focus.place.time12} <span className="tz">{focus.place.abbreviation}</span></dd>
            </div>
            <div>
              <dt>Daylight saving time</dt>
              <dd>{focus.place.isDST ? `Yes. ${focus.place.zoneName}.` : `No. ${focus.place.zoneName}.`}</dd>
            </div>
            <div>
              <dt>GMT</dt>
              <dd>{focus.gmt}</dd>
            </div>
          </dl>
        ) : (
          <p className="quiet">{checking ? "Looking up the selected city." : "Choose a city and check it."}</p>
        )}
      </section>

      <section>
        <div className="section-title">
          <h2>Service call log</h2>
          <span className="service">World Clock Pro</span>
        </div>
        <p>One line per city. The newest check is at the top. Each line tells backend folks whether to execute the service call.</p>
        {log.length === 0 && checking ? <p className="quiet">Waiting for the first check.</p> : null}
        <ul className="log">
          {log.map((entry) => (
            <li key={entry.key} className={entry.open ? "ok" : "err"}>{entry.text}</li>
          ))}
        </ul>
      </section>

      {toast ? (
        <div key={toast.id} className={`toast toast-${toast.tone}`} role="status" aria-live="polite">
          <div>
            <p className="toast-title">{toast.title}</p>
            <p className="toast-message">{toast.message}</p>
          </div>
          <button type="button" className="toast-close" onClick={() => setToast(null)}>Close</button>
        </div>
      ) : null}

      <footer className="stream">
        <span className="service">World Clock Pro</span>
        <p>{focus?.text || (checking ? "Checking whether to execute the service call." : "The execution line appears here.")}</p>
      </footer>
    </main>
  );
}
