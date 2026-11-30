'use client';

import { useEffect, useState } from 'react';

// Ticks every second with the viewer's own local time — not a static
// timestamp frozen at build/deploy time.
function formatNow(date: Date): string {
  const datePart = date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const timePart = date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}

export default function LiveClock() {
  // Lazily seeded on first render (server or client) — suppressHydrationWarning
  // below covers the few-second drift between server render and client mount.
  const [now, setNow] = useState<string>(() => formatNow(new Date()));

  useEffect(() => {
    const id = setInterval(() => setNow(formatNow(new Date())), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <p className="vq-clock" suppressHydrationWarning>
      {now}
    </p>
  );
}
