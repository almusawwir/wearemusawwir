"use client";

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { parseStatus } from '../../lib/eventStyles';
import {
  formatDate, isPastEvent, priceText, getFormatLabel, dmLink, sortUpcoming,
} from '../../lib/eventHelpers';

const SITE = "https://3amideas.club";
const EAGER_COUNT = 3;      // photos loaded as soon as the gallery is near
const AHEAD_PX = 700;       // how far ahead (sideways) to start loading ≈ 2 photos
const LB_NEAR = 2;          // fullscreen viewer: load this many either side
const SLIDE_MS = 3000;       // desktop left side: how long each photo stays
const SLIDE_VIDEO_MAX = 15000; // a video plays once through, up to this long
const DESC_PREVIEW = 200;   // characters of description shown before "See more"

/* Only direct video files can play in the browser's video player */
const PLAYABLE_VIDEO = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;

function EventImage({ src, alt, fill, sizes, priority, quality, style, className, onLoad, onError }) {
  const isExternal = src && src.startsWith('http');
  if (isExternal) {
    return <img src={src} alt={alt} style={style} className={className}
                loading={priority ? "eager" : "lazy"} decoding="async"
                onLoad={onLoad} onError={onError} />;
  }
  return <Image src={src} alt={alt} fill={fill} sizes={sizes} priority={priority} quality={quality}
                loading={!priority ? "lazy" : undefined} style={style} className={className}
                onLoad={onLoad} onError={onError} />;
}

/* Triangle + dots loader */
function Loader({ delay = 0 }) {
  return (
    <span className="ldr" aria-hidden="true">
      <svg className="tri" viewBox="0 0 46 42">
        <path d="M23 3 L43 39 L3 39 Z" pathLength="100" style={{ animationDelay: `${delay}s` }} />
      </svg>
      <span className="dots"><i></i><i></i><i></i></span>
    </span>
  );
}

/* One gallery photo in the strip. Downloads only when the gallery is on
   screen AND this photo is within about 2 photos of the visible area.
   Tapping it opens the fullscreen viewer. */
function LazyShot({ src, alt, index, total, active, rootRef, onOpen }) {
  const ref = useRef(null);
  const [inRange, setInRange] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!active || inRange) return;
    if (index < EAGER_COUNT) { setInRange(true); return; }

    const el = ref.current;
    const root = rootRef.current;
    if (!el || !root) { setInRange(true); return; }

    const io = new IntersectionObserver((entries) => {
      if (entries.some(e => e.isIntersecting)) {
        setInRange(true);
        io.disconnect();
      }
    }, { root, rootMargin: `0px ${AHEAD_PX}px 0px ${AHEAD_PX}px` });

    io.observe(el);
    return () => io.disconnect();
  }, [active, inRange, index, rootRef]);

  return (
    <button type="button" ref={ref} className={`shot ${loaded ? 'is-loaded' : ''}`}
            onClick={() => onOpen(index)} aria-label={`Open photo ${index + 1} of ${total}`}>
      {!loaded && !failed && <Loader delay={(index % 4) * 0.2} />}
      {failed && <span className="ldr fail">Photo unavailable</span>}
      {inRange && !failed && (
        <EventImage src={src} alt={alt} fill sizes="(max-width: 820px) 70vw, 320px"
                    className="lz" style={{ objectFit: 'cover', width: '100%', height: '100%' }}
                    onLoad={() => setLoaded(true)}
                    onError={() => setFailed(true)} />
      )}
    </button>
  );
}

/* One slide in the fullscreen viewer. Loads only when it's within
   LB_NEAR of the photo on screen, and stays loaded after that. */
function LbSlide({ src, alt, near }) {
  const [mounted, setMounted] = useState(near);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => { if (near) setMounted(true); }, [near]);

  return (
    <div className={`lb-slide ${loaded ? 'is-loaded' : ''}`}>
      {!loaded && !failed && <Loader />}
      {failed && <span className="ldr fail">Photo unavailable</span>}
      {mounted && !failed && (
        <EventImage src={src} alt={alt} fill sizes="100vw" quality={85}
                    className="lz" style={{ objectFit: 'contain', width: '100%', height: '100%' }}
                    onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
      )}
    </div>
  );
}

/* Event video. Shows the loader until it can play; disappears entirely
   if the link isn't a playable video file or fails to load. */
function VideoShot({ src, active }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  if (failed || !PLAYABLE_VIDEO.test(src)) return null;

  return (
    <div className={`shot vid ${ready ? 'is-loaded' : ''}`}>
      {!ready && <Loader />}
      {active && (
        <video src={src} className="lz" autoPlay loop muted playsInline preload="metadata"
               onLoadedData={() => setReady(true)} onError={() => setFailed(true)} />
      )}
    </div>
  );
}

/* Desktop left side: the event image first, then the gallery in random order.
   Photos fill the box (cropped, never stretched). The video is shown whole.
   Phones, and people who turned off animations, only get the event image,
   and nothing extra is downloaded for them. */
function HeroSlides({ cover, title, photos, video, paused }) {
  const boxRef = useRef(null);
  const videoRef = useRef(null);
  const shownAt = useRef(0);
  const videoMs = useRef(SLIDE_VIDEO_MAX);
  const [slides, setSlides] = useState([]);          // empty = just the event image
  const [pos, setPos] = useState({ cur: 0, prev: null });
  const [ready, setReady] = useState({});
  const [bad, setBad] = useState({});
  const [stopped, setStopped] = useState(false);
  const [inView, setInView] = useState(true);
  const mediaKey = [...photos, video].join('|');

  // Switch on only for desktop screens with animations allowed
  useEffect(() => {
    const mq = window.matchMedia('(min-width:1024px) and (prefers-reduced-motion:no-preference)');
    const setup = () => {
      const list = photos.filter(p => p !== cover).map(src => ({ src }));
      if (video) list.push({ src: video, isVideo: true });
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
      setPos({ cur: 0, prev: null });
      setReady({});
      setBad({});
      shownAt.current = Date.now();
      setSlides(mq.matches && list.length ? [{ src: cover }, ...list] : []);
    };
    setup();
    mq.addEventListener('change', setup);
    return () => mq.removeEventListener('change', setup);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cover, mediaKey]);

  // Rest while the photo is scrolled out of sight
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setInView(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const { cur, prev } = pos;
  let next = cur;
  for (let i = 1; i < slides.length; i++) {
    const n = (cur + i) % slides.length;
    if (!bad[n]) { next = n; break; }
  }
  const canMove = slides.length > 1 && next !== cur;
  const running = canMove && !stopped && !paused && inView;
  const nextReady = !!ready[next];
  const curIsVideo = !!(slides[cur] && slides[cur].isVideo);

  // Move on only when the next one has finished loading, so there's never a blank
  useEffect(() => {
    if (!running || !nextReady) return;
    const hold = curIsVideo ? videoMs.current : SLIDE_MS;
    const wait = Math.max(0, hold - (Date.now() - shownAt.current));
    const id = setTimeout(() => {
      shownAt.current = Date.now();
      setPos({ cur: next, prev: cur });
    }, wait);
    return () => clearTimeout(id);
  }, [running, nextReady, curIsVideo, cur, next]);

  // The video plays only while it's the one on show
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = true;
    if (curIsVideo && !stopped && !paused && inView) v.play().catch(() => {});
    else v.pause();
  }, [curIsVideo, stopped, paused, inView, cur]);

  const markReady = (i) => setReady(o => (o[i] ? o : { ...o, [i]: true }));
  const markBad = (i) => setBad(o => (o[i] ? o : { ...o, [i]: true }));
  // Only three are ever on the page: the last one, this one and the next one
  const layers = slides.length > 1 ? [...new Set([prev, cur, next])].filter(i => i !== null && !bad[i]) : [];

  return (
    <div className="heropin" ref={boxRef}>
      <EventImage src={cover} alt={title} fill priority quality={85}
                  sizes="100vw" style={{ objectFit: 'cover', width: '100%', height: '100%' }} />
      {layers.map(i => (
        <div key={i} aria-hidden="true"
             className={`hs ${i === cur ? 'now' : i === prev ? 'was' : ''} ${i === cur && prev !== null ? 'in' : ''} ${slides[i].isVideo ? 'isvid' : ''}`}>
          {slides[i].isVideo ? (
            <video ref={videoRef} src={slides[i].src} muted loop playsInline preload="auto"
                   onLoadedData={(e) => {
                     const d = e.currentTarget.duration;
                     videoMs.current = d && isFinite(d) ? Math.min(Math.max(d * 1000, SLIDE_MS), SLIDE_VIDEO_MAX) : SLIDE_VIDEO_MAX;
                     markReady(i);
                   }}
                   onError={() => markBad(i)} />
          ) : (
            <EventImage src={slides[i].src} alt="" fill quality={85} sizes="75vw"
                        style={{ objectFit: 'cover', width: '100%', height: '100%' }}
                        onLoad={() => markReady(i)} onError={() => markBad(i)} />
          )}
        </div>
      ))}
      {canMove && (
        <button type="button" className="hs-btn" onClick={() => setStopped(v => !v)}
                aria-label={stopped ? 'Play photos' : 'Pause photos'}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            {stopped ? <path d="M5 3l12 7-12 7z" /> : <path d="M4 3h4v14H4zM12 3h4v14h-4z" />}
          </svg>
        </button>
      )}
    </div>
  );
}

export default function EventClient({ currentEvent, suggestedEvents, targetId }) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [descOpen, setDescOpen] = useState(false);
  const [lbOpen, setLbOpen] = useState(null);   // index the viewer opened at, or null
  const [lbIndex, setLbIndex] = useState(0);    // photo currently on screen
  const stripRef = useRef(null);
  const lbRef = useRef(null);
  const [stripActive, setStripActive] = useState(false);

  // Start loading gallery media only once the gallery is close to the screen
  useEffect(() => {
    const el = stripRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setStripActive(true);
        io.disconnect();
      }
    }, { rootMargin: '300px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  /* ── Photo viewer ── */
  const openLb = (i) => { setLbIndex(i); setLbOpen(i); };
  const closeLb = () => setLbOpen(null);

  // Jump straight to the tapped photo when the viewer opens
  useEffect(() => {
    if (lbOpen === null) return;
    const el = lbRef.current;
    if (el) el.scrollTop = lbOpen * el.clientHeight;
  }, [lbOpen]);

  const onLbScroll = () => {
    const el = lbRef.current;
    if (!el || !el.clientHeight) return;
    const i = Math.round(el.scrollTop / el.clientHeight);
    setLbIndex(prev => (prev === i ? prev : i));
  };

  // Keyboard: Esc closes, arrows / space move between photos
  useEffect(() => {
    if (lbOpen === null) return;
    const onKey = (e) => {
      const el = lbRef.current;
      if (!el) return;
      if (e.key === 'Escape') { setLbOpen(null); return; }
      if (['ArrowDown', 'ArrowRight', 'PageDown', ' '].includes(e.key)) {
        e.preventDefault();
        el.scrollBy({ top: el.clientHeight, behavior: 'smooth' });
      }
      if (['ArrowUp', 'ArrowLeft', 'PageUp'].includes(e.key)) {
        e.preventDefault();
        el.scrollBy({ top: -el.clientHeight, behavior: 'smooth' });
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [lbOpen]);

  // Freeze the page behind the viewer or the booking picker
  const anyOverlay = lbOpen !== null || isModalOpen;
  useEffect(() => {
    if (!anyOverlay) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, [anyOverlay]);

  if (!currentEvent) {
    return (
      <div className="tam">
        <style dangerouslySetInnerHTML={{ __html: baseCss }} />
        <div className="notfound">
          <h1>Event not found</h1>
          <p>This one may have ended, or the link might be wrong.</p>
          <Link className="btn pink" href="/event">See all events</Link>
        </div>
      </div>
    );
  }

  const title = currentEvent.title;
  const s = parseStatus(currentEvent.status);
  const past = isPastEvent(currentEvent);
  const longDate = formatDate(currentEvent.date, 'long');
  const shortDate = formatDate(currentEvent.date);
  const time = (currentEvent.time || '').trim();
  const price = priceText(currentEvent, false);
  const hasOriginalPrice = currentEvent.original_price && currentEvent.original_price.trim() !== '' && price !== 'Free';

  // Description: full paragraphs, plus a 200-character preview cut at a whole word
  const paragraphs = currentEvent.description ? currentEvent.description.split('\n').filter(p => p.trim() !== '') : [];
  const flatDesc = paragraphs.join(' ').replace(/\s+/g, ' ').trim();
  const needsMore = flatDesc.length > DESC_PREVIEW;
  let descPreview = flatDesc;
  if (needsMore) {
    const cut = flatDesc.slice(0, DESC_PREVIEW);
    const lastSpace = cut.lastIndexOf(' ');
    descPreview = (lastSpace > DESC_PREVIEW * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:–-]+$/, '') + '…';
  }

  // Sheet text → lists
  const providedList = currentEvent.provided ? currentEvent.provided.split(',').map(i => i.trim()).filter(Boolean) : [];
  const bringList = currentEvent.bring ? currentEvent.bring.split(',').map(i => i.trim()).filter(Boolean) : [];
  const flowList = currentEvent.flow ? currentEvent.flow.split('\n').filter(i => i.trim() !== '') : [];
  const galleryImages = currentEvent.gallery ? currentEvent.gallery.split(',').map(i => i.trim()).filter(Boolean) : [];
  const videoSrc = currentEvent.video ? currentEvent.video.trim() : '';
  const hasPlayableVideo = videoSrc && PLAYABLE_VIDEO.test(videoSrc);

  // Sharing
  const shareUrl = `${SITE}/event/${targetId}`;
  const shareText = `${title}${currentEvent.tagline ? ` — ${currentEvent.tagline}` : ''}\n\nCome along:`;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const handleNativeShare = async () => {
    if (navigator.share) {
      try { await navigator.share({ title, text: shareText, url: shareUrl }); }
      catch (err) { if (err?.name !== 'AbortError') console.error("Error sharing", err); }
    } else {
      handleCopyLink();
    }
  };

  // Booking links from the sheet
  const bookingLinks = [
    { id: 'form', url: currentEvent.form_link, label: 'RSVP directly', recommend: true },
    { id: 'district', url: currentEvent.district_link, label: 'Book on District' },
    { id: 'meetup', url: currentEvent.meetup_link, label: 'Book on Meetup' },
    { id: 'bookmyshow', url: currentEvent.bookmyshow_link, label: 'Book on BookMyShow' }
  ].filter(link => link.url && link.url.trim() !== '');

  const whenText = `${shortDate}${time ? `, ${time}` : ''}`;

  /* What the main button does, decided by date + status */
  let cta;
  if (past) {
    cta = { label: "This one's happened", disabled: true };
  } else if (s.code === 'SOLDOUT') {
    cta = { label: 'Sold out', disabled: true };
  } else if (s.code === 'INVITE') {
    cta = { label: currentEvent.button_text || s.cta, href: dmLink(`Hi! I'd love an invite to ${title} on ${whenText}.`), external: true };
  } else if (s.code === 'SOON') {
    cta = { label: currentEvent.button_text || s.cta, href: dmLink(`Hi! Let me know when booking opens for ${title}.`), external: true };
  } else if (bookingLinks.length === 0) {
    cta = {
      label: currentEvent.button_text || (s.code === 'DEFAULT' ? 'Message us' : s.cta),
      href: dmLink(`Hi! I'd like to join ${title} on ${whenText}.`),
      external: true,
    };
  } else if (bookingLinks.length === 1) {
    cta = { label: currentEvent.button_text || s.cta, href: bookingLinks[0].url, external: true };
  } else {
    cta = { label: currentEvent.button_text || s.cta, modal: true };
  }

  const ctaEl = (cls) => {
    if (cta.disabled) return <span className={`${cls} off`}>{cta.label}</span>;
    if (cta.modal) return <button type="button" className={cls} onClick={() => setIsModalOpen(true)}>{cta.label}</button>;
    return <a className={cls} href={cta.href} target="_blank" rel="noopener noreferrer">{cta.label}</a>;
  };

  const showBadge = !past && s.badgeType !== 'none' && s.badge;

  // Other upcoming events only
  const others = sortUpcoming((suggestedEvents || []).filter(e => e.id && !isPastEvent(e))).slice(0, 6);

  return (
    <div className={`tam ${currentEvent.image_url ? 'split' : ''}`}>
      <style dangerouslySetInnerHTML={{ __html: baseCss }} />

      <header className="top">
        <div className="wrap bar">
          <Link href="/" aria-label="3 AM Ideas home" style={{ display: 'flex', alignItems: 'center' }}>
            <Image src="/images/white_logo.png" alt="3 AM Ideas" width={130} height={32} priority style={{ height: 28, width: 'auto' }} />
          </Link>
          <nav className="navlinks">
            <Link href="/event">← All events</Link>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className={`hero ${s.lit && !past ? 'lit' : ''}`}>
          {s.lit && !past && (
            <span className="lights" aria-hidden="true">
              <svg viewBox="0 0 300 26" preserveAspectRatio="none">
                <path d="M0 4 Q 37 22 75 4 T 150 4 T 225 4 T 300 4" fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".55" />
              </svg>
              {Array.from({ length: 9 }).map((_, i) => <i key={i} style={{ animationDelay: `${(i % 4) * 0.35}s` }} />)}
            </span>
          )}
          <div className="wrap">
            <div className="tags">
              <span className="fmtlabel">{getFormatLabel(currentEvent)}</span>
              {showBadge && (
                <span className={`hbadge ${s.badgeType === 'stamp' ? 'stampy' : ''}`}>
                  {s.badgeType === 'dot' && <i className="blink"></i>}
                  {s.badge}
                </span>
              )}
              {past && <span className="hbadge">Happened</span>}
            </div>
            <h1>{title}</h1>
            {currentEvent.tagline && <p className="tagline">{currentEvent.tagline}</p>}
          </div>
          {currentEvent.image_url && (
            <div className="heroimg">
              <HeroSlides cover={currentEvent.image_url} title={title} photos={galleryImages}
                          video={hasPlayableVideo ? videoSrc : ''} paused={anyOverlay} />
            </div>
          )}
        </section>

        {/* Desktop: right column, part 1. Phone: just the next sections */}
        <div className="col-a">
        {past && (
          <div className="wrap">
            <div className="pastnote">
              <p>This event has already happened.</p>
              <Link href="/event">See what&apos;s coming up →</Link>
            </div>
          </div>
        )}

        <section className="wrap block b-date">
          <h2 className="h2">Date &amp; time</h2>
          <div>
            <p className="big">{longDate}</p>
            {time && <p className="plain">{time}</p>}
          </div>
        </section>

        <section className="wrap block b-loc">
          <h2 className="h2">Location</h2>
          <div>
            <p className="big">{currentEvent.location_main || 'TBA'}</p>
            {currentEvent.location_sub && <p className="plain">{currentEvent.location_sub}</p>}
            {currentEvent.map_link && (
              <a className="inline" href={currentEvent.map_link} target="_blank" rel="noreferrer">Open in Maps ↗</a>
            )}
          </div>
        </section>

        {paragraphs.length > 0 && (
          <section className="wrap block">
            <h2 className="h2">What is this?</h2>
            <div className="prose">
              {descOpen || !needsMore
                ? paragraphs.map((p, idx) => <p key={idx}>{p}</p>)
                : <p>{descPreview}</p>}
              {needsMore && (
                <button type="button" className="more-btn" onClick={() => setDescOpen(o => !o)} aria-expanded={descOpen}>
                  {descOpen ? 'See less' : 'See more'}
                </button>
              )}
            </div>
          </section>
        )}

        </div>

        {/* Gallery: after the description on phone, full width below both columns on desktop */}
        {(galleryImages.length > 0 || hasPlayableVideo) && (
          <section className="block noborder gallery">
            <div className="wrap ghead">
              <h2 className="h2">A glimpse</h2>
              {galleryImages.length > 0 && (
                <span className="gcount">
                  {galleryImages.length > 3 ? `${galleryImages.length} photos · swipe → · tap to enlarge` : 'Tap to enlarge'}
                </span>
              )}
            </div>
            <div className="strip" ref={stripRef}>
              {hasPlayableVideo && <VideoShot src={videoSrc} active={stripActive} />}
              {galleryImages.map((img, idx) => (
                <LazyShot key={idx} src={img} index={idx} total={galleryImages.length}
                          alt={`${title} photo ${idx + 1}`}
                          active={stripActive} rootRef={stripRef} onOpen={openLb} />
              ))}
            </div>
          </section>
        )}

        {/* Desktop: right column, part 2 */}
        <div className="col-b">
        <section className="wrap block">
          <h2 className="h2">Price</h2>
          <div>
            <p className="big">
              {hasOriginalPrice && <span className="old">₹{currentEvent.original_price}</span>}
              {price}
            </p>
            {s.code === 'INVITE' && !past && <p className="plain">Free, but by invite only.</p>}
          </div>
        </section>

        {flowList.length > 0 && (
          <section className="wrap block">
            <h2 className="h2">The flow</h2>
            <ol className="flow">
              {flowList.map((step, idx) => <li key={idx}><b>{idx + 1}</b><span>{step}</span></li>)}
            </ol>
          </section>
        )}

        {(providedList.length > 0 || bringList.length > 0) && (
          <section className="wrap block">
            <h2 className="h2">Come prepared</h2>
            <div className="twocol">
              {providedList.length > 0 && (
                <div>
                  <span className="sublbl">We provide</span>
                  <ul className="tagslist">{providedList.map((item, idx) => <li key={idx}>{item}</li>)}</ul>
                </div>
              )}
              {bringList.length > 0 && (
                <div>
                  <span className="sublbl">You bring</span>
                  <ul className="tagslist alt">{bringList.map((item, idx) => <li key={idx}>{item}</li>)}</ul>
                </div>
              )}
            </div>
          </section>
        )}

        {!past && (
          <section className="wrap block">
            <h2 className="h2">Bring someone</h2>
            <div className="sharebtns">
              <button type="button" className="btn" onClick={handleCopyLink}>{copied ? 'Link copied' : 'Copy link'}</button>
              <button type="button" className="btn dark" onClick={handleNativeShare}>Share</button>
            </div>
          </section>
        )}

        </div>

        {others.length > 0 && (
          <section className="block noborder nextup">
            <div className="wrap"><h2 className="h2 wide">Coming up</h2></div>
            <div className="strip">
              {others.map((event) => {
                const es = parseStatus(event.status);
                return (
                  <Link href={`/event/${event.id.trim()}`} key={event.id} className="sugg">
                    {es.badgeType !== 'none' && es.badge && (
                      <span className="sbadge">
                        {es.badgeType === 'dot' && <i className="blink"></i>}{es.badge}
                      </span>
                    )}
                    <span className="sdate">{formatDate(event.date)}</span>
                    <span className="sname">{event.title}</span>
                    <span className="sgo">View event</span>
                  </Link>
                );
              })}
            </div>
          </section>
        )}
      </main>

      <footer>
        <div className="wrap bar">
          <div>
            <Image src="/images/white_logo.png" alt="3 AM Ideas" width={120} height={30} style={{ height: 24, width: 'auto' }} />
            <small>© {new Date().getFullYear()} 3 AM Ideas, Bangalore</small>
          </div>
          <nav>
            <Link href="/">Home</Link>
            <Link href="/about">About</Link>
            <Link href="/terms">Terms &amp; Conditions</Link>
            <a href="mailto:wearemusawwir@gmail.com">Contact</a>
          </nav>
        </div>
      </footer>

      {/* Sticky booking bar */}
      <div className="stickybar">
        <div className="wrap sb">
          <div className="sbinfo">
            <span className="sbprice">
              {hasOriginalPrice && <span className="old">₹{currentEvent.original_price}</span>}
              {price}
            </span>
            <span className="sbdate">{whenText}</span>
          </div>
          {ctaEl('sbcta')}
        </div>
      </div>

      {/* Booking platform picker */}
      {isModalOpen && (
        <div className="modalwrap" role="dialog" aria-modal="true" aria-label="Choose where to book"
             onClick={() => setIsModalOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="mhead">
              <h3>Where to book</h3>
              <button type="button" onClick={() => setIsModalOpen(false)} aria-label="Close">✕</button>
            </div>
            <div className="mlinks">
              {bookingLinks.map((link) => (
                <a key={link.id} href={link.url} target="_blank" rel="noreferrer" className={link.recommend ? 'mlink best' : 'mlink'}>
                  <span>{link.label}</span>
                  {link.recommend && <small>No platform fees. Goes straight to us.</small>}
                </a>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen photo viewer */}
      {lbOpen !== null && (
        <div className="lb" role="dialog" aria-modal="true" aria-label="Photo viewer">
          <button type="button" className="lb-x" onClick={closeLb} aria-label="Close photos" autoFocus>✕</button>
          <span className="lb-count" aria-live="polite">{lbIndex + 1} / {galleryImages.length}</span>
          <div className="lb-scroll" ref={lbRef} onScroll={onLbScroll}>
            {galleryImages.map((img, i) => (
              <LbSlide key={i} src={img} alt={`${title} photo ${i + 1}`}
                       near={Math.abs(i - lbIndex) <= LB_NEAR} />
            ))}
          </div>
          {lbIndex < galleryImages.length - 1 && <span className="lb-hint">Scroll for the next one ↓</span>}
        </div>
      )}
    </div>
  );
}

const baseCss = `
@import url('https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@700;900&family=Instrument+Sans:wght@400;500;600&display=swap');

html,body{margin:0;padding:0;width:100%;max-width:100%}
html{scroll-behavior:smooth}
.tam{
  min-width:0;
  --pink:#FF0065; --pink-soft:#FFE3EE; --black:#000; --white:#fff; --grey:#5c5c5c;
  --display:"Big Shoulders Display","Arial Narrow",Impact,sans-serif;
  --body:"Instrument Sans",system-ui,-apple-system,"Segoe UI",sans-serif;
  font-family:var(--body); background:var(--white); color:var(--black);
  line-height:1.55; font-size:17px; width:100%; max-width:100vw; min-height:100vh;
  overflow-x:hidden; overflow-x:clip;
  padding-bottom:96px;
}
.tam *{box-sizing:border-box}
.tam a{color:inherit}
.tam :focus-visible{outline:3px solid var(--pink);outline-offset:3px}
.tam .wrap{max-width:900px;margin:0 auto;padding:0 24px;width:100%}

/* Not found */
.tam .notfound{min-height:70vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;gap:10px}
.tam .notfound h1{font-family:var(--display);font-weight:900;font-size:clamp(40px,10vw,90px);line-height:.95;margin:0}
.tam .notfound p{margin:0 0 14px;color:var(--grey)}

/* Header */
.tam .top{position:sticky;top:0;z-index:60;background:var(--black);color:var(--white);padding-top:env(safe-area-inset-top,0px)}
.tam .bar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-top:16px;padding-bottom:16px;min-height:64px}
.tam .navlinks{display:flex;align-items:center;gap:20px;font-size:16px;font-weight:500}
.tam .navlinks a{text-decoration:none;opacity:.85;padding:8px 2px;white-space:nowrap}
.tam .navlinks a:hover{opacity:1;color:var(--pink)}

/* Hero */
.tam .hero{position:relative;padding-top:34px}
.tam .hero.lit{background:var(--black);color:var(--white);padding-top:52px;overflow:hidden}
.tam .tags{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:14px}
.tam .fmtlabel{font-size:13px;font-weight:600}
.tam .hbadge{display:inline-flex;align-items:center;gap:7px;font-size:12.5px;font-weight:600;padding:4px 10px;border:2px solid currentColor}
.tam .hbadge.stampy{color:var(--pink);border-color:var(--pink);font-family:var(--display);font-weight:900;font-size:18px;
  transform:rotate(-3deg);padding:1px 10px}
.tam .blink{width:9px;height:9px;border-radius:50%;background:var(--pink);animation:tamblink 1.1s steps(1) infinite;flex:0 0 auto;display:inline-block}
@keyframes tamblink{50%{opacity:0}}
.tam .hero h1{font-family:var(--display);font-weight:900;font-size:clamp(44px,11vw,120px);line-height:.94;letter-spacing:-.5px;margin:0;word-break:break-word}
.tam .tagline{font-size:19px;color:var(--pink);font-weight:500;margin:12px 0 0;max-width:46ch}
.tam .heroimg{position:relative;width:100%;aspect-ratio:16/9;margin-top:26px;border-top:2px solid var(--black);border-bottom:2px solid var(--black);background:#eee;overflow:hidden}
.tam .heropin{position:absolute;inset:0}
.tam .hs{position:absolute;inset:0;overflow:hidden;opacity:0;z-index:0}
.tam .hs.was{opacity:1;z-index:1}
.tam .hs.now{opacity:1;z-index:2}
.tam .hs.in{animation:tamslide .9s cubic-bezier(.16,1,.3,1) both}
@keyframes tamslide{from{opacity:0;transform:translateY(36px)}to{opacity:1;transform:none}}
.tam .hs.isvid{background:var(--black)}
.tam .hs video{display:block;width:100%;height:100%;object-fit:contain}
.tam .hs-btn{position:absolute;left:16px;bottom:16px;z-index:3;width:44px;height:44px;padding:11px;cursor:pointer;
  background:var(--black);border:2px solid var(--white);color:var(--white)}
.tam .hs-btn svg{display:block;width:100%;height:100%;fill:currentColor}
.tam .hero.lit .heroimg{border-color:var(--white)}

/* Festival lights */
.tam .lights{position:absolute;top:0;left:0;right:0;height:30px;z-index:3;color:#fff;pointer-events:none;display:block}
.tam .lights svg{position:absolute;inset:0;width:100%;height:100%}
.tam .lights i{position:absolute;top:0;width:8px;height:8px;border-radius:50%;animation:tamglow 2.4s ease-in-out infinite}
.tam .lights i:nth-child(2){left:6%;top:10px;background:#FF0065;box-shadow:0 0 9px #FF0065}
.tam .lights i:nth-child(3){left:17%;top:17px;background:#FFC53D;box-shadow:0 0 9px #FFC53D}
.tam .lights i:nth-child(4){left:28%;top:10px;background:#4DA3FF;box-shadow:0 0 9px #4DA3FF}
.tam .lights i:nth-child(5){left:39%;top:4px;background:#FF0065;box-shadow:0 0 9px #FF0065}
.tam .lights i:nth-child(6){left:50%;top:10px;background:#3DDC84;box-shadow:0 0 9px #3DDC84}
.tam .lights i:nth-child(7){left:61%;top:17px;background:#FFC53D;box-shadow:0 0 9px #FFC53D}
.tam .lights i:nth-child(8){left:72%;top:10px;background:#FF0065;box-shadow:0 0 9px #FF0065}
.tam .lights i:nth-child(9){left:83%;top:4px;background:#4DA3FF;box-shadow:0 0 9px #4DA3FF}
.tam .lights i:nth-child(10){left:93%;top:12px;background:#FFC53D;box-shadow:0 0 9px #FFC53D}
@keyframes tamglow{0%,100%{opacity:1}50%{opacity:.35}}

/* Past note */
.tam .pastnote{margin-top:24px;border:2px dashed var(--black);padding:16px 18px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.tam .pastnote p{margin:0;font-weight:600}
.tam .pastnote a{font-weight:600;color:var(--pink);text-decoration:none}

/* Blocks */
.tam .block{display:grid;grid-template-columns:190px 1fr;gap:28px;padding-top:28px;padding-bottom:28px;border-bottom:1px solid var(--black)}
.tam .block.noborder{display:block}
.tam .block.gallery{padding-top:28px;padding-bottom:28px;border-bottom:1px solid var(--black)}
.tam .h2{font-family:var(--display);font-weight:900;font-size:30px;line-height:1;margin:0}
.tam .h2.wide{margin-bottom:18px}
.tam .ghead{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:18px;flex-wrap:wrap}
.tam .gcount{font-size:13.5px;color:var(--grey);font-weight:500}
.tam .big{font-family:var(--display);font-weight:900;font-size:clamp(26px,4.5vw,38px);line-height:1.08;margin:0}
.tam .big .old{font-family:var(--body);font-weight:400;font-size:18px;text-decoration:line-through;opacity:.45;margin-right:10px}
.tam .plain{margin:6px 0 0;font-size:16px;color:var(--grey)}
.tam .inline{display:inline-block;margin-top:12px;font-weight:600;font-size:15px;text-decoration:underline}
.tam .prose p{margin:0 0 14px;font-size:16.5px;max-width:64ch}
.tam .prose p:last-of-type{margin-bottom:0}
.tam .more-btn{display:inline-block;margin-top:12px;padding:0;background:none;border:0;font:inherit;font-size:15px;font-weight:600;
  color:var(--pink);text-decoration:underline;text-underline-offset:3px;cursor:pointer}

.tam .flow{list-style:none;margin:0;padding:0}
.tam .flow li{display:grid;grid-template-columns:40px 1fr;gap:12px;padding:10px 0;border-bottom:1px dashed #bbb;font-size:16px}
.tam .flow li:last-child{border-bottom:0}
.tam .flow b{font-family:var(--display);font-weight:900;font-size:24px;line-height:1;color:var(--pink)}

.tam .twocol{display:grid;grid-template-columns:1fr 1fr;gap:26px}
.tam .sublbl{font-size:12.5px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--grey);display:block;margin-bottom:10px}
.tam .tagslist{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.tam .tagslist li{border:2px solid var(--black);padding:6px 12px;font-size:14.5px;font-weight:500}
.tam .tagslist.alt li{background:var(--pink-soft);border-color:var(--pink)}

/* Strips */
.tam .strip{display:flex;gap:12px;overflow-x:auto;scroll-snap-type:x proximity;padding:0 24px 10px;scrollbar-width:none;
  overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch}
.tam .strip::-webkit-scrollbar{display:none}

/* Gallery photo + loader */
.tam .shot{position:relative;flex:0 0 auto;width:min(70vw,320px);aspect-ratio:4/5;scroll-snap-align:center;background:#f3f3f3;
  overflow:hidden;border:2px solid var(--black);padding:0;margin:0;display:block;font:inherit;
  appearance:none;-webkit-appearance:none}
button.shot{cursor:zoom-in}
.tam .shot .lz{opacity:0;transform:scale(1.02);transition:opacity .55s ease, transform .8s cubic-bezier(.16,1,.3,1)}
.tam .shot.is-loaded .lz{opacity:1;transform:none}
@media (hover:hover){ .tam button.shot.is-loaded:hover .lz{transform:scale(1.04)} }
.tam .shot.vid{aspect-ratio:9/16;width:min(58vw,250px);background:#111}
.tam .shot.vid video{width:100%;height:100%;object-fit:cover;display:block}
.tam .shot.vid .dots i{background:#fff}
.tam .ldr{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;z-index:1;pointer-events:none}
.tam .ldr.fail{font-size:13px;color:var(--grey);font-weight:500}
.tam .tri{width:40px;height:36px;overflow:visible}
.tam .tri path{fill:none;stroke:var(--pink);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round;
  stroke-dasharray:100;stroke-dashoffset:100;animation:tamdraw 2.2s cubic-bezier(.65,0,.35,1) infinite}
@keyframes tamdraw{0%{stroke-dashoffset:100;opacity:.35}45%{stroke-dashoffset:0;opacity:1}55%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:-100;opacity:.35}}
.tam .dots{display:flex;gap:6px}
.tam .dots i{width:6px;height:6px;border-radius:50%;background:var(--black);opacity:.15;animation:tamdot 1.4s ease-in-out infinite}
.tam .dots i:nth-child(2){animation-delay:.2s}
.tam .dots i:nth-child(3){animation-delay:.4s}
@keyframes tamdot{0%,100%{opacity:.15;transform:translateY(0)}50%{opacity:.8;transform:translateY(-3px)}}

/* Fullscreen photo viewer — scroll / swipe up and down between photos */
.tam .lb{position:fixed;inset:0;z-index:300;background:#000;color:#fff;animation:tamfade .2s ease}
@keyframes tamfade{from{opacity:0}to{opacity:1}}
.tam .lb-scroll{position:absolute;inset:0;overflow-y:auto;overflow-x:hidden;scroll-snap-type:y mandatory;
  overscroll-behavior:contain;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.tam .lb-scroll::-webkit-scrollbar{display:none}
.tam .lb-slide{position:relative;width:100%;height:100%;scroll-snap-align:start;scroll-snap-stop:always}
.tam .lb-slide img{position:absolute;inset:0}
.tam .lb-slide .lz{opacity:0;transition:opacity .45s ease}
.tam .lb-slide.is-loaded .lz{opacity:1}
.tam .lb .dots i{background:#fff}
.tam .lb .ldr.fail{color:#aaa}
.tam .lb-x{position:absolute;top:calc(12px + env(safe-area-inset-top,0px));right:12px;z-index:2;width:48px;height:48px;
  background:rgba(0,0,0,.6);border:2px solid #fff;color:#fff;font-size:20px;cursor:pointer;font-family:inherit}
.tam .lb-count{position:absolute;top:calc(24px + env(safe-area-inset-top,0px));left:16px;z-index:2;font-size:14px;font-weight:600;
  background:rgba(0,0,0,.6);padding:4px 10px;pointer-events:none}
.tam .lb-hint{position:absolute;bottom:calc(20px + env(safe-area-inset-bottom,0px));left:50%;transform:translateX(-50%);z-index:2;
  font-size:13px;background:rgba(0,0,0,.6);padding:5px 12px;pointer-events:none;white-space:nowrap}

/* Suggested events */
.tam .sugg{position:relative;flex:0 0 auto;width:min(68vw,280px);scroll-snap-align:start;border:2px solid var(--black);padding:18px;
  display:flex;flex-direction:column;gap:6px;text-decoration:none;background:var(--white);transition:transform .15s ease, box-shadow .15s ease}
.tam .sbadge{display:inline-flex;align-self:flex-start;align-items:center;gap:6px;font-size:11.5px;font-weight:600;padding:2px 8px;border:2px solid var(--black);margin-bottom:4px}
.tam .sdate{font-size:13px;font-weight:600;color:var(--pink)}
.tam .sname{font-family:var(--display);font-weight:900;font-size:28px;line-height:1.08;word-break:break-word}
.tam .sgo{margin-top:8px;font-size:14px;font-weight:600;text-decoration:underline}
@media (hover:hover){ .tam .sugg:hover{transform:translate(-3px,-3px);box-shadow:6px 6px 0 var(--black)} }

/* Buttons */
.tam .btn{display:inline-block;padding:13px 22px;font-weight:600;font-size:15px;text-decoration:none;border:2px solid var(--black);
  text-align:center;background:var(--white);color:var(--black);cursor:pointer;font-family:inherit}
.tam .btn.pink{background:var(--pink);border-color:var(--pink);color:var(--white)}
.tam .btn.dark{background:var(--black);border-color:var(--black);color:var(--white)}
.tam .sharebtns{display:flex;gap:12px;flex-wrap:wrap}
.tam .sharebtns .btn{flex:1 1 0;min-width:140px}

/* Footer */
.tam footer{background:var(--black);color:var(--white);padding:32px 0 calc(40px + env(safe-area-inset-bottom,0px))}
.tam footer .bar{flex-wrap:wrap;align-items:flex-start;min-height:auto}
.tam footer nav{display:flex;gap:20px;flex-wrap:wrap;font-size:15px}
.tam footer small{display:block;color:#9a9a9a;margin-top:10px;font-size:13px}

/* Sticky booking bar */
.tam .stickybar{position:fixed;left:0;right:0;bottom:0;z-index:70;background:var(--white);border-top:3px solid var(--black);
  padding-bottom:env(safe-area-inset-bottom,0px)}
.tam .sb{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:12px;padding-bottom:12px}
.tam .sbinfo{display:flex;flex-direction:column;gap:1px;min-width:0}
.tam .sbprice{font-family:var(--display);font-weight:900;font-size:30px;line-height:1}
.tam .sbprice .old{font-family:var(--body);font-weight:400;font-size:15px;text-decoration:line-through;opacity:.45;margin-right:8px}
.tam .sbdate{font-size:13px;color:var(--grey);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tam .sbcta{flex:0 0 auto;display:inline-block;padding:15px 30px;font-weight:600;font-size:16px;text-decoration:none;
  background:var(--pink);border:2px solid var(--pink);color:var(--white);text-align:center;cursor:pointer;font-family:inherit}
.tam .sbcta.off{background:var(--white);border-color:#bbb;color:var(--grey);cursor:not-allowed}

/* Modal */
.tam .modalwrap{position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.55);display:flex;align-items:flex-end;justify-content:center}
.tam .modal{background:var(--white);width:100%;max-width:520px;border:3px solid var(--black);border-bottom:0;padding:22px 22px calc(26px + env(safe-area-inset-bottom,0px))}
.tam .mhead{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px}
.tam .mhead h3{font-family:var(--display);font-weight:900;font-size:30px;line-height:1;margin:0}
.tam .mhead button{background:none;border:0;font-size:20px;cursor:pointer;padding:6px 10px;font-family:inherit}
.tam .mlinks{display:flex;flex-direction:column;gap:10px}
.tam .mlink{display:block;border:2px solid var(--black);padding:14px 16px;text-decoration:none;font-weight:600;font-size:16px}
.tam .mlink small{display:block;font-weight:400;font-size:13px;opacity:.75;margin-top:3px}
.tam .mlink.best{background:var(--pink);border-color:var(--pink);color:var(--white)}

@media (max-width:820px){
  .tam{padding-bottom:92px}
  .tam .wrap{padding:0 20px}
  .tam .strip{padding:0 20px 10px}
  .tam .bar{padding-top:14px;padding-bottom:14px;min-height:60px}
  .tam .navlinks{gap:16px;font-size:14.5px}
  .tam .hero{padding-top:26px}
  .tam .hero.lit{padding-top:44px}
  .tam .tagline{font-size:16.5px}
  .tam .heroimg{aspect-ratio:4/3;margin-top:20px}
  .tam .block{grid-template-columns:1fr;gap:10px;padding-top:22px;padding-bottom:22px}
  .tam .block.gallery{padding-top:22px;padding-bottom:22px}
  .tam .h2{font-size:24px}
  .tam .gcount{font-size:12.5px}
  .tam .prose p{font-size:16px}
  .tam .twocol{grid-template-columns:1fr;gap:20px}
  .tam .sharebtns{flex-direction:column}
  .tam .sharebtns .btn{width:100%}
  .tam .sb{padding-top:10px;padding-bottom:10px;gap:12px}
  .tam .sbprice{font-size:26px}
  .tam .sbcta{padding:14px 18px;font-size:15px;flex:1 1 auto;max-width:62%}
  .tam footer nav{gap:16px;margin-top:16px}
}
/* ── Desktop only: image fixed on the left, title and details on the right ── */
@media (min-width:1024px){
  .tam.split{--headh:72px;--barh:84px}
  .tam.split .wrap{max-width:none;padding-left:40px;padding-right:40px}
  .tam.split .top .bar{height:var(--headh);padding-top:0;padding-bottom:0}
  .tam.split .sb{height:var(--barh);padding-top:0;padding-bottom:0}

  .tam.split main{position:relative;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-rows:auto auto 1fr auto auto}
  .tam.split .hero{display:contents}
  .tam.split .heroimg{grid-area:1/1/4/2;overflow:visible;aspect-ratio:auto;width:auto;margin:0;border:0}
  .tam.split .heropin{position:sticky;inset:auto;top:var(--headh);overflow:hidden;
    height:calc(100vh - var(--headh) - var(--barh) - 3px);min-height:420px}
  .tam.split .hero > .wrap{grid-area:1/2;padding-top:36px;padding-bottom:28px;border-left:2px solid var(--black);border-bottom:1px solid var(--black)}
  .tam.split .hero h1{font-size:clamp(56px,6.2vw,112px)}
  .tam.split .hero.lit > .wrap{background:var(--black);color:var(--white);padding-top:56px}
  .tam.split .lights{grid-area:1/2}

  .tam.split .col-a{grid-area:2/2;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);border-left:2px solid var(--black)}
  .tam.split .col-a > *{grid-column:1/-1}
  .tam.split .col-a > .b-date{grid-column:1}
  .tam.split .col-a > .b-loc{grid-column:2;border-left:1px solid var(--black)}
  .tam.split .pastnote{margin-bottom:24px}
  .tam.split .col-a > .wrap:not(.block){border-bottom:1px solid var(--black)}
  .tam.split .col-b{grid-area:3/2;border-left:2px solid var(--black)}
  .tam.split .col-b > .block:last-child{border-bottom:0}
  .tam.split .col-a .block,.tam.split .col-b .block{display:block}
  .tam.split .col-a .h2,.tam.split .col-b .h2{font-size:26px;margin-bottom:12px}

  .tam.split .gallery{grid-area:4/1/5/3;border-top:2px solid var(--black);border-bottom:0;padding-top:40px;padding-bottom:44px}
  .tam.split .nextup{grid-area:5/1/6/3;border-top:2px solid var(--black);border-bottom:0;padding-top:40px;padding-bottom:44px}
  .tam.split .gallery .h2,.tam.split .nextup .h2{font-size:38px}
  .tam.split .strip{padding-left:40px;padding-right:40px;scroll-padding-left:40px}
}
@media (max-width:360px){
  .tam .wrap{padding:0 16px}
  .tam .strip{padding:0 16px 10px}
  .tam .sbprice{font-size:22px}
  .tam .sbcta{padding:13px 12px;font-size:14px}
}
@media (prefers-reduced-motion:reduce){
  html{scroll-behavior:auto}
  .tam .sugg,.tam .shot .lz,.tam .lb-slide .lz{transition:none}
  .tam .blink,.tam .lights i,.tam .tri path,.tam .dots i,.tam .lb{animation:none}
  .tam .tri path{stroke-dashoffset:0}
}
`;