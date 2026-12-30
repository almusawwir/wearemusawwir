"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import Papa from 'papaparse';
import { parseStatus } from '../lib/eventStyles';
import { parseEventDate, isPastEvent } from '../lib/eventHelpers';

const WHATSAPP_URL = "https://chat.whatsapp.com/BCJSRhlPN3E1JNk4OCzPlc";
// Your CMS sheet (same one the homepage reads). Date, time, place, map, "bring" and price all come from here.
const CSV_URL = "https://docs.google.com/spreadsheets/d/e/2PACX-1vTSSCmEDqxpPn1OEzXR3geUaynoeGhrswVO5xf8zKETC8xOq1oimP1SiapOAsSPY_nEMTHoDeacTgKC/pub?gid=0&single=true&output=csv";

// An event counts as Tamasha if its ID STARTS with "TAMASHA" (TAMASHA-0301, TAMASHA-0702 ...)
const TAMASHA_ID = /^tamasha/i;

/* Only used if a Tamasha has a price above 0 in the sheet. Price 0 = no payment step at all. */
const UPI_ID = 'nazi4272m-2@okicici';
const PAYEE_NAME = 'Nazim Mansuri';
const QR_IMAGE = '/images/pay.jpeg';

/* ── The questions. No commas inside an option, please: answers are saved comma-separated. ── */
const PARTS = [
  'Act something out', 'Improvise on the spot', 'Tell a story', 'Sing or make music',
  'Draw or make art', 'Talk to strangers', 'Watch first then jump in', 'Surprise me',
];
const SPOTLIGHT = [
  'I bow. Obviously.',
  'I panic and then I commit.',
  'I pull someone else in with me.',
  'I need a tiny push.',
];
const CHARACTERS = ['Main character', 'Comic relief', 'Mysterious stranger', 'Social butterfly', 'Quiet observer', 'Plot twist'];

const MAX_FILE_MB = 12;
const MAX_SIDE = 1600;
const TARGET_BYTES = 1.5 * 1024 * 1024;

const MESSAGES = {
  event: 'Pick the Tamasha you want to come to.',
  name: 'We need something to call you.',
  whatsapp: 'That number looks a little off. Check it once?',
  social: 'Add your Instagram or LinkedIn.',
  birthday: 'Add your birthday.',
  parts: 'Pick at least one. You can change your mind on the day.',
  spotlight: 'Pick one. The light is on you.',
  character: 'Pick one.',
  consent: 'Tick this and we can begin.',
  shot: 'Upload your payment screenshot.',
};

/* ── Reading Tamasha dates from the CMS sheet ── */
function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
function dateLabel(raw) {
  const d = parseEventDate(raw);
  if (!d) return (raw || '').toString().trim() || 'Date coming soon';
  const weekday = d.toLocaleDateString('en-IN', { weekday: 'long' });
  const month = d.toLocaleDateString('en-IN', { month: 'long' });
  return `${weekday} ${ordinal(d.getDate())} ${month}`;
}
function priceNumber(p) {
  const n = parseInt(String(p || '').replace(/[^\d]/g, ''), 10);
  return isNaN(n) ? 0 : n;
}

/* Shrinks a screenshot to a small JPEG so it uploads fast on mobile data */
async function compressImage(file) {
  let src;
  try {
    src = await createImageBitmap(file);
  } catch {
    src = await new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new window.Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unreadable')); };
      img.src = url;
    });
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(src.width, src.height));
  const cw = Math.max(1, Math.round(src.width * scale));
  const ch = Math.max(1, Math.round(src.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = cw; canvas.height = ch;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cw, ch);
  ctx.drawImage(src, 0, 0, cw, ch);
  if (src.close) src.close();
  let q = 0.85, dataUrl = '';
  for (let i = 0; i < 4; i++) {
    dataUrl = canvas.toDataURL('image/jpeg', q);
    if (dataUrl.length * 0.75 < TARGET_BYTES) break;
    q -= 0.15;
  }
  return { dataUrl, base64: dataUrl.split(',')[1] };
}

const EMPTY = {
  event: '', name: '', whatsapp: '', social: '', birthday: '', parts: [], spotlight: '', character: '',
  line: '', consent: false, company: '',
};

export default function TamashaJoinPage() {
  const [f, setF] = useState(EMPTY);
  const [events, setEvents] = useState([]);
  const [load, setLoad] = useState('loading');  // loading | ready | error
  const [shot, setShot] = useState(null);
  const [shotBusy, setShotBusy] = useState(false);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState('idle'); // idle | loading | success | error
  const [copied, setCopied] = useState(false);
  const fileRef = useRef(null);

  const loadEvents = () => {
    setLoad('loading');
    fetch(`${CSV_URL}&cb=${Date.now()}`, { cache: 'no-store' })
      .then(res => { if (!res.ok) throw new Error('sheet'); return res.text(); })
      .then(text => {
        const { data } = Papa.parse(text, {
          header: true,
          skipEmptyLines: true,
          transformHeader: (h) => h.trim().toLowerCase().replace(/^\uFEFF/, ''),
        });
        const list = data
          .filter(e => e.id && TAMASHA_ID.test(e.id.trim()) && e.title && e.title.trim() && !isPastEvent(e))
          .map(e => ({
            id: e.id.trim(),
            title: e.title.trim(),
            date: dateLabel(e.date),
            when: [dateLabel(e.date), (e.time || '').trim()].filter(Boolean).join(', '),
            where: [e.location_main, e.location_sub].map(x => (x || '').trim()).filter(Boolean).join(' · '),
            map: /^https?:\/\//i.test((e.map_link || '').trim()) ? e.map_link.trim() : '',
            bring: (e.bring || '').trim(),
            price: priceNumber(e.price),
            full: parseStatus(e.status).code === 'SOLDOUT',
            sort: (parseEventDate(e.date) || new Date(8640000000000000)).getTime(),
          }))
          .sort((a, b) => a.sort - b.sort);
        setEvents(list);

        // Pre-select ?event=ID from the link, otherwise the next open one
        const open = list.filter(e => !e.full);
        const wanted = (new URLSearchParams(window.location.search).get('event') || '').toLowerCase();
        const pick = open.find(e => e.id.toLowerCase() === wanted) || open[0];
        if (pick) setF(prev => ({ ...prev, event: pick.id }));
        setLoad('ready');
      })
      .catch(() => setLoad('error'));
  };
  useEffect(loadEvents, []);

  const open = events.filter(e => !e.full);
  const selected = open.find(e => e.id === f.event) || null;
  const price = selected ? selected.price : 0;
  const needsPay = price > 0;
  const manyDates = events.length > 1;

  const ORDER = useMemo(() => [
    'event',
    'name', 'whatsapp', 'social', 'birthday', 'parts', 'spotlight', 'character',
    ...(needsPay ? ['shot'] : []),
    'consent',
  ], [needsPay]);

  const TOTAL = ORDER.length;
  const today = new Date().toISOString().slice(0, 10);
  const digits = f.whatsapp.replace(/\D/g, '');
  const done = {
    event: !!selected,
    name: f.name.trim().length > 0,
    whatsapp: digits.length >= 10 && digits.length <= 13,
    social: f.social.trim().length >= 3,
    birthday: /^\d{4}-\d{2}-\d{2}$/.test(f.birthday) && f.birthday <= today,
    parts: f.parts.length > 0,
    spotlight: !!f.spotlight,
    character: !!f.character,
    consent: f.consent,
    shot: !!shot,
  };
  const answered = ORDER.filter(k => done[k]).length;
  const pct = status === 'success' ? 100 : Math.round((answered / TOTAL) * 100);

  const clearErr = (k) => setErrors(prev => (prev[k] ? { ...prev, [k]: undefined } : prev));
  const setField = (k, v) => { setF(prev => ({ ...prev, [k]: v })); clearErr(k); };
  const togglePart = (v) => {
    setF(prev => ({ ...prev, parts: prev.parts.includes(v) ? prev.parts.filter(x => x !== v) : [...prev.parts, v] }));
    clearErr('parts');
  };

  const upiLink = `upi://pay?pa=${encodeURIComponent(UPI_ID)}&pn=${encodeURIComponent(PAYEE_NAME)}&am=${price}&cu=INR&tn=${encodeURIComponent(selected ? selected.title : 'Tamasha')}`;
  const copyUpi = async () => {
    try {
      await navigator.clipboard.writeText(UPI_ID);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const onPick = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setErrors(p => ({ ...p, shot: 'Please choose an image.' })); return; }
    if (file.size > MAX_FILE_MB * 1024 * 1024) { setErrors(p => ({ ...p, shot: `Keep it under ${MAX_FILE_MB}MB.` })); return; }
    clearErr('shot');
    setShotBusy(true);
    try { setShot({ ...(await compressImage(file)), name: file.name }); }
    catch { setErrors(p => ({ ...p, shot: "Couldn't read that image. Try a PNG or JPG." })); }
    finally { setShotBusy(false); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (status === 'loading' || shotBusy || !selected) return;

    const errs = {};
    ORDER.forEach(k => { if (!done[k]) errs[k] = MESSAGES[k]; });
    setErrors(errs);
    const first = ORDER.find(k => errs[k]);
    if (first) {
      const el = document.getElementById(`q-${first}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const input = el.querySelector('input[type=text], input[type=tel], input[type=date]');
        if (input) input.focus({ preventScroll: true });
      }
      return;
    }

    setStatus('loading');
    const params = new URLSearchParams();
    params.set('name', f.name.trim());
    params.set('whatsapp', f.whatsapp.trim());
    params.set('social', f.social.trim());
    params.set('birthday', f.birthday);
    params.set('parts', f.parts.join(', '));
    params.set('spotlight', f.spotlight);
    params.set('character', f.character);
    params.set('line', f.line.trim());
    params.set('consent', 'Yes');
    params.set('source', selected.id);
    params.set('event', `${selected.title} · ${selected.date}`);
    params.set('amount', String(price));
    if (needsPay && shot) {
      params.set('screenshot', shot.base64);
      params.set('screenshotType', 'image/jpeg');
    }
    params.set('company', f.company); // honeypot

    // Our own server only says "ok" once Google confirms the row is saved
    try {
      const res = await fetch('/api/tamasha/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: params.toString(),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || 'Could not save');
      setStatus('success');
      window.scrollTo({ top: 0 });
    } catch (err) {
      console.error('Tamasha submit failed:', err);
      setStatus('error');
    }
  };

  const renderChoice = ({ key, num, title, note, options, multi, stack }) => (
    <fieldset className="q" id={`q-${key}`}>
      <legend><em>{num}</em>{title}{note && <span className="note">{note}</span>}</legend>
      <div className={`chips ${stack ? 'stack' : ''}`}>
        {options.map(opt => (
          <label className="chip" key={opt}>
            <input type={multi ? 'checkbox' : 'radio'} name={key} value={opt}
                   checked={multi ? f[key].includes(opt) : f[key] === opt}
                   onChange={() => (multi ? togglePart(opt) : setField(key, opt))} />
            <span>{opt}</span>
          </label>
        ))}
      </div>
      {errors[key] && <p className="err" role="alert">{errors[key]}</p>}
    </fieldset>
  );

  const textQ = ({ key, num, title, type = 'text', ...rest }) => (
    <div className="q" id={`q-${key}`}>
      <label className="ql" htmlFor={key}><em>{num}</em>{title}</label>
      <input id={key} type={type} value={f[key]} onChange={(e) => setField(key, e.target.value)} {...rest} />
      {errors[key] && <p className="err" role="alert">{errors[key]}</p>}
    </div>
  );

  return (
    <div className="tam">
      <style dangerouslySetInnerHTML={{ __html: `
        @import url('https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@700;900&family=Instrument+Sans:wght@400;500;600&display=swap');

        html,body{margin:0;padding:0;width:100%;max-width:100%}
        html{scroll-behavior:smooth;background:#000}
        .tam{
          min-width:0;
          --pink:#FF0065; --black:#000; --white:#fff; --grey:#9a9a9a;
          --display:"Big Shoulders Display","Arial Narrow",Impact,sans-serif;
          --body:"Instrument Sans",system-ui,-apple-system,"Segoe UI",sans-serif;
          font-family:var(--body); background:var(--black); color:var(--white);
          line-height:1.55; font-size:17px; width:100%; max-width:100vw; min-height:100vh;
          overflow-x:hidden; overflow-x:clip;
        }
        .tam *{box-sizing:border-box}
        .tam a{color:inherit}
        .tam .brand{color:var(--pink)}
        .tam :focus-visible{outline:3px solid var(--white);outline-offset:3px}
        .tam .col{max-width:640px;margin:0 auto;padding:0 24px;width:100%}

        .tam .top{position:sticky;top:0;z-index:60;background:var(--black);padding-top:env(safe-area-inset-top,0px)}
        .tam .bar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-top:14px;padding-bottom:14px;min-height:60px}
        .tam .barright{display:flex;align-items:center;gap:18px;font-size:15px;font-weight:500}
        .tam .barright a{text-decoration:none;opacity:.85;padding:8px 2px}
        .tam .barright a:hover{opacity:1;color:var(--pink)}
        .tam .count{font-weight:600;color:var(--pink);min-width:44px;text-align:right}
        .tam .prog{height:4px;background:#262626}
        .tam .prog i{display:block;height:100%;background:var(--pink);transition:width .35s cubic-bezier(.33,1,.68,1)}

        .tam .intro{padding-top:34px;padding-bottom:6px}
        .tam h1{font-family:var(--display);font-weight:900;font-size:clamp(42px,11vw,88px);line-height:.94;letter-spacing:-.5px;margin:0 0 16px}
        .tam .intro p{margin:0 0 10px;font-size:16px;color:#d6d6d6;max-width:52ch}
        .tam .introbox{margin:16px 0 0;padding:14px 16px;border:2px solid var(--pink);font-size:15px;color:#fff}

        .tam form{display:flex;flex-direction:column;gap:44px;padding-top:26px;padding-bottom:56px}
        .tam .sec{display:flex;flex-direction:column;gap:30px;border-top:1px solid #333;padding-top:24px}
        .tam .sech{font-family:var(--display);font-weight:900;font-size:30px;line-height:1;margin:0;text-transform:uppercase;letter-spacing:.02em}
        .tam .sech em{font-style:normal;color:var(--pink);margin-right:10px}

        .tam .q{border:0;margin:0;padding:0;min-width:0;display:block}
        .tam .q label.ql,.tam .q legend{display:block;padding:0;margin:0 0 14px;font-size:17.5px;font-weight:600;line-height:1.3}
        .tam .q em{font-style:normal;font-family:var(--display);font-weight:900;font-size:24px;color:var(--pink);margin-right:10px}
        .tam .note{display:block;margin:4px 0 0 34px;font-size:13.5px;font-weight:400;color:var(--grey)}
        .tam input[type=text],.tam input[type=tel],.tam input[type=date],.tam textarea{
          font:inherit;font-size:16px;padding:14px;border:2px solid var(--white);background:#0b0b0b;color:var(--white);width:100%;border-radius:0}
        .tam input[type=date]{color-scheme:dark;min-height:52px}
        .tam textarea{resize:vertical;min-height:120px}
        .tam input::placeholder,.tam textarea::placeholder{color:#777}
        .tam input:focus,.tam textarea:focus{outline:none;border-color:var(--pink);box-shadow:3px 3px 0 var(--pink)}
        .tam .err{margin:10px 0 0;color:var(--pink);font-weight:600;font-size:14px}

        .tam .chips{display:flex;flex-wrap:wrap;gap:10px}
        .tam .chips.stack{display:grid;grid-template-columns:1fr;gap:10px}
        .tam .chip{position:relative;cursor:pointer;display:inline-block}
        .tam .chips.stack .chip span{display:block}
        .tam .chip input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}
        .tam .chip span{display:inline-block;padding:12px 16px;border:2px solid var(--white);font-weight:500;font-size:15.5px;
          line-height:1.3;min-height:46px;user-select:none;-webkit-user-select:none;transition:background .15s ease,border-color .15s ease}
        .tam .chip input:checked + span{background:var(--pink);border-color:var(--pink);color:var(--white);font-weight:600}
        .tam .chip input:focus-visible + span{outline:3px solid var(--white);outline-offset:3px}
        @media (hover:hover){ .tam .chip span:hover{border-color:var(--pink)} }

        .tam .terms{margin:0 0 18px;padding:18px 18px 18px 36px;border:2px solid #333;background:#0b0b0b}
        .tam .terms li{margin:0 0 10px;font-size:15px;color:#d6d6d6}
        .tam .terms li:last-child{margin-bottom:0}
        .tam .consent{display:flex;align-items:flex-start;gap:12px;cursor:pointer;font-size:15.5px;font-weight:500}
        .tam .consent input{width:24px;height:24px;flex:0 0 auto;margin:1px 0 0;accent-color:var(--pink)}
        .tam .consent a{color:var(--pink);font-weight:600;text-decoration:underline;text-underline-offset:3px}

        .tam .evs{display:flex;flex-direction:column;gap:10px}
        .tam .ev{position:relative;cursor:pointer;display:block}
        .tam .ev input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}
        .tam .evbox{display:flex;flex-direction:column;gap:3px;padding:14px 16px;border:2px solid var(--white);transition:background .15s ease,border-color .15s ease}
        .tam .evtop{display:flex;justify-content:space-between;align-items:baseline;gap:12px}
        .tam .evtop b{font-weight:600;font-size:16.5px}
        .tam .evprice{font-family:var(--display);font-weight:900;font-size:26px;line-height:1;white-space:nowrap}
        .tam .evwhen{font-size:14.5px;color:#d6d6d6}
        .tam .evsold{align-self:flex-start;margin-top:4px;font-size:12px;font-weight:600;padding:1px 7px;border:2px solid currentColor}
        .tam .ev input:checked + .evbox{background:var(--pink);border-color:var(--pink)}
        .tam .ev input:checked + .evbox .evwhen{color:#fff}
        .tam .ev input:focus-visible + .evbox{outline:3px solid var(--white);outline-offset:3px}
        .tam .ev.off{cursor:not-allowed;opacity:.45}
        @media (hover:hover){ .tam .ev:not(.off) .evbox:hover{border-color:var(--pink)} }
        .tam .wildwarn{margin:12px 0 0;padding:14px 16px;border:2px solid var(--pink);background:#1a0610;font-size:15px;font-weight:600;color:#fff}

        .tam .paycard{border:2px solid var(--pink);padding:18px}
        .tam .paycard .row{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap}
        .tam .paycard .lbl{font-size:12.5px;text-transform:uppercase;letter-spacing:.12em;color:var(--grey);font-weight:600}
        .tam .paycard .amt{font-family:var(--display);font-weight:900;font-size:40px;line-height:1}
        .tam .payfor{margin:6px 0 0;font-size:14px;color:#d6d6d6}
        .tam .hintline{color:var(--grey);font-size:14px;margin:8px 0 0}
        .tam .qr{max-width:280px;margin:16px auto 0;background:#fff}
        .tam .qrhint{margin:12px 0 0;font-size:13.5px;color:var(--grey);text-align:center}
        .tam .upi{margin-top:14px;display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap}
        .tam .upi code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:15px;background:#161616;padding:8px 10px;word-break:break-all}
        .tam .smallbtn{font:inherit;font-weight:600;font-size:14px;padding:9px 14px;background:transparent;color:var(--white);border:2px solid var(--white);cursor:pointer;border-radius:0}
        .tam .upibtn{display:block;text-align:center;margin-top:14px;padding:14px;font-weight:600;font-size:15.5px;text-decoration:none;
          background:var(--pink);border:2px solid var(--pink);color:var(--white)}
        @media (min-width:821px){ .tam .upibtn{display:none} }
        .tam .refund{margin:12px 0 0;font-size:13.5px;color:#d6d6d6}

        .tam .upload{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;
          border:2px dashed var(--white);padding:26px 16px;cursor:pointer;min-height:130px}
        .tam .upload strong{font-weight:600}
        .tam .upload span{font-size:13.5px;color:var(--grey)}
        .tam .upload.busy{opacity:.6;cursor:wait}
        @media (hover:hover){ .tam .upload:hover{border-color:var(--pink)} }
        .tam .fileinput{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}
        .tam .preview{display:flex;gap:14px;align-items:flex-start}
        .tam .preview img{width:96px;height:auto;max-height:170px;object-fit:cover;border:2px solid var(--white);background:#111}
        .tam .preview .meta{display:flex;flex-direction:column;gap:10px;align-items:flex-start;min-width:0}
        .tam .preview .fname{font-size:13.5px;color:var(--grey);word-break:break-all}

        .tam .submit{width:100%;font:inherit;font-weight:600;font-size:16.5px;padding:17px;min-height:56px;border:2px solid var(--pink);
          background:var(--pink);color:var(--white);cursor:pointer;border-radius:0}
        .tam .submit:disabled{opacity:.6;cursor:wait}
        .tam .formerr{margin:12px 0 0;color:var(--pink);font-weight:600;font-size:14.5px;text-align:center}
        .tam .tiny{margin:14px 0 0;font-size:13px;color:var(--grey);text-align:center}
        .tam .hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0;pointer-events:none}

        .tam .donewrap{padding-top:70px;padding-bottom:70px}
        .tam .done h2{font-family:var(--display);font-weight:900;font-size:clamp(40px,10vw,78px);line-height:.98;margin:0 0 16px}
        .tam .done p{margin:0 0 16px;font-size:17px;color:#d6d6d6;max-width:46ch}
        .tam .done .donebox{margin:0 0 26px;padding:14px 16px;border:2px solid #333;font-size:15px;color:#d6d6d6;max-width:46ch}
        .tam .btns{display:flex;gap:12px;flex-wrap:nowrap}
        .tam .btn{flex:1 1 0;display:inline-block;padding:14px 16px;font-weight:600;font-size:15px;text-decoration:none;
          border:2px solid var(--white);text-align:center;white-space:nowrap;color:var(--white)}
        .tam .btn.pink{background:var(--pink);border-color:var(--pink)}

        .tam footer{border-top:1px solid #222;padding-top:28px;padding-bottom:calc(36px + env(safe-area-inset-bottom,0px))}
        .tam .fnav{display:flex;gap:20px;flex-wrap:wrap;font-size:15px;color:#bdbdbd}
        .tam .fnav a{text-decoration:none}
        .tam .fnav a:hover{color:var(--pink)}
        .tam footer small{display:block;margin-top:14px;color:#777;font-size:13px}

        .tam .hintline a{color:var(--pink);font-weight:600}

        @media (max-width:820px){
          .tam .col{padding:0 20px}
          .tam .intro{padding-top:26px}
          .tam .intro p{font-size:15.5px}
          .tam form{gap:36px;padding-top:22px}
          .tam .sech{font-size:26px}
          .tam .donewrap{padding-top:46px;padding-bottom:50px}
          .tam .btns{flex-direction:column}
        }
        @media (max-width:360px){ .tam .col{padding:0 16px} }
        @media (prefers-reduced-motion:reduce){ html{scroll-behavior:auto} .tam .prog i,.tam .chip span,.tam .evbox{transition:none} }
      `}} />

      <header className="top">
        <div className="col bar">
          <Link href="/" aria-label="3 AM Ideas home" style={{ display: 'flex', alignItems: 'center' }}>
            <Image src="/images/white_logo.png" alt="3 AM Ideas" width={130} height={32} priority style={{ height: 28, width: 'auto' }} />
          </Link>
          <div className="barright">
            <Link href="/event">← Events</Link>
            <span className="count" aria-live="polite">{status === 'success' ? 'Done' : `${answered}/${TOTAL}`}</span>
          </div>
        </div>
        <div className="prog" role="progressbar" aria-label="Form progress" aria-valuemin={0} aria-valuemax={TOTAL} aria-valuenow={answered}>
          <i style={{ width: `${pct}%` }} />
        </div>
      </header>

      <main>
        {status === 'success' && selected ? (
          <div className="done donewrap">
            <div className="col">
              <h2>Take a bow. You&apos;re on the list.</h2>
              <p>
                <b>{selected.title}</b>, {selected.when}{selected.where ? <> at {selected.where}</> : null}.{' '}
                We&apos;ll confirm {needsPay ? 'once we\u2019ve checked your payment' : 'your spot'} on WhatsApp.
              </p>
              {(selected.bring || selected.map) && (
                <div className="donebox">
                  {selected.bring && <>Bring: {selected.bring}. </>}
                  {selected.map && <a href={selected.map} target="_blank" rel="noopener noreferrer">Open the map</a>}
                </div>
              )}
              <div className="btns">
                <a className="btn pink" href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">Join WhatsApp</a>
                <Link className="btn" href="/event">See all events</Link>
              </div>
            </div>
          </div>
        ) : (
          <>
            <section className="intro">
              <div className="col">
                <h1><span className="brand">Tamasha</span><br />Come play a part.</h1>
                <p>You might arrive as a stranger. You might leave with a story worth telling.</p>
                <p>A little acting, a little improvisation, unexpected characters and people coming together to create something completely spontaneous.</p>
                <p className="introbox">No experience needed. Just bring yourself and your imagination.</p>
              </div>
            </section>

            <div className="col">
              {load === 'loading' && <p className="hintline" style={{ padding: '20px 0 80px' }}>Finding the next Tamasha…</p>}
              {load === 'error' && (
                <div style={{ padding: '20px 0 80px' }}>
                  <p className="hintline" style={{ marginBottom: 14 }}>We couldn&apos;t load the date just now.</p>
                  <button type="button" className="smallbtn" onClick={loadEvents}>Try again</button>
                </div>
              )}
              {load === 'ready' && open.length === 0 && (
                <p className="hintline" style={{ padding: '20px 0 80px' }}>
                  {events.length ? 'This Tamasha is full.' : 'No Tamasha is open right now.'} The next one gets announced in
                  our <a href={WHATSAPP_URL} target="_blank" rel="noopener noreferrer">WhatsApp group</a> first.
                </p>
              )}

              {load === 'ready' && open.length > 0 && (
                <form onSubmit={submit} noValidate>

                  <div className="sec">
                    <h2 className="sech"><em>01</em>You walk in</h2>
                    <fieldset className="q" id="q-event">
                      <legend><em>1</em>{manyDates ? 'Which Tamasha are you coming to?' : 'You\u2019re coming to'}</legend>
                      <div className="evs">
                        {events.map(ev => (
                          <label key={ev.id} className={`ev ${ev.full ? 'off' : ''}`}>
                            <input type="radio" name="event" value={ev.id} checked={f.event === ev.id}
                                   disabled={ev.full} onChange={() => setField('event', ev.id)} />
                            <span className="evbox">
                              <span className="evtop">
                                <b>{ev.title}</b>
                                <span className="evprice">{ev.price ? `₹${ev.price}` : 'Free'}</span>
                              </span>
                              <span className="evwhen">{ev.when}</span>
                              {ev.where && <span className="evwhen">{ev.where}</span>}
                              {ev.full && <span className="evsold">Full</span>}
                            </span>
                          </label>
                        ))}
                      </div>
                      {selected && selected.map && (
                        <p className="hintline"><a href={selected.map} target="_blank" rel="noopener noreferrer">Open the map</a></p>
                      )}
                      {errors.event && <p className="err" role="alert">{errors.event}</p>}
                    </fieldset>
                    {textQ({ key: 'name', num: 2, title: 'What do we call you?', autoComplete: 'name', maxLength: 80 })}
                    {textQ({ key: 'whatsapp', num: 3, title: 'WhatsApp number?', type: 'tel', autoComplete: 'tel', inputMode: 'tel', placeholder: '+91 00000 00000', maxLength: 20 })}
                    {textQ({ key: 'social', num: 4, title: 'Instagram or LinkedIn?', autoComplete: 'off', autoCapitalize: 'none', placeholder: 'Profile link or @handle', maxLength: 200 })}
                    {textQ({ key: 'birthday', num: 5, title: 'Birthday?', type: 'date', max: today })}
                  </div>

                  <div className="sec">
                    <h2 className="sech"><em>02</em>The light finds you</h2>
                    {renderChoice({ key: 'parts', num: 6, title: 'What would you play along with?', note: 'Pick as many as you like', options: PARTS, multi: true })}
                    {renderChoice({ key: 'spotlight', num: 7, title: 'A spotlight lands on you. What happens?', options: SPOTLIGHT, stack: true })}
                    {renderChoice({ key: 'character', num: 8, title: 'Which character are you in most rooms?', options: CHARACTERS })}
                    <div className="q" id="q-line">
                      <label className="ql" htmlFor="line"><em>9</em>Finish the line: “Nobody expected me to…”
                        <span className="note">Optional, but we&apos;d love it</span>
                      </label>
                      <textarea id="line" rows={3} value={f.line} maxLength={500} onChange={(e) => setField('line', e.target.value)} />
                    </div>
                  </div>

                  {needsPay && (
                    <div className="sec">
                      <h2 className="sech"><em>03</em>Payment</h2>
                      <div className="paycard">
                        <div className="row">
                          <span className="lbl">Participation fee</span>
                          <span className="amt">₹{price}</span>
                        </div>
                        <p className="payfor">{selected.title} · {selected.date}</p>
                        <div className="qr">
                          <Image src={QR_IMAGE} alt={`UPI QR code to pay ${PAYEE_NAME}`} width={1152} height={1600}
                                 sizes="280px" style={{ width: '100%', height: 'auto', display: 'block' }} />
                        </div>
                        <p className="qrhint">Scan with any UPI app. On your phone? Use the button below.</p>
                        <div className="upi">
                          <code>{UPI_ID}</code>
                          <button type="button" className="smallbtn" onClick={copyUpi}>{copied ? 'Copied' : 'Copy'}</button>
                        </div>
                        <a className="upibtn" href={upiLink}>Pay ₹{price} in your UPI app</a>
                      </div>
                      <div className="q" id="q-shot">
                        <label className="ql" htmlFor="shotfile"><em>10</em>Upload payment screenshot</label>
                        <input id="shotfile" ref={fileRef} className="fileinput" type="file" accept="image/*" onChange={onPick} />
                        {!shot ? (
                          <label htmlFor="shotfile" className={`upload ${shotBusy ? 'busy' : ''}`}>
                            <strong>{shotBusy ? 'Preparing your image…' : 'Tap to choose a screenshot'}</strong>
                            <span>PNG or JPG. We shrink it so it uploads fast.</span>
                          </label>
                        ) : (
                          <div className="preview">
                            <img src={shot.dataUrl} alt="Your payment screenshot" />
                            <div className="meta">
                              <span className="fname">{shot.name}</span>
                              <button type="button" className="smallbtn" onClick={() => fileRef.current && fileRef.current.click()}>Change</button>
                              <button type="button" className="smallbtn" onClick={() => setShot(null)}>Remove</button>
                            </div>
                          </div>
                        )}
                        {errors.shot && <p className="err" role="alert">{errors.shot}</p>}
                      </div>
                    </div>
                  )}

                  <div className="q" id="q-consent">
                    <label className="consent">
                      <input type="checkbox" checked={f.consent} onChange={(e) => setField('consent', e.target.checked)} />
                      <span>
                        I&apos;ll play kind, I know photos and videos may be taken, and I agree to
                        the <Link href="/terms" target="_blank" rel="noopener noreferrer">Terms &amp; Conditions</Link>.
                      </span>
                    </label>
                    {errors.consent && <p className="err" role="alert">{errors.consent}</p>}
                  </div>

                  <input className="hp" type="text" name="company" value={f.company} tabIndex={-1} autoComplete="off"
                         aria-hidden="true" onChange={(e) => setF(prev => ({ ...prev, company: e.target.value }))} />

                  <div>
                    <button className="submit" type="submit" disabled={status === 'loading' || shotBusy}>
                      {status === 'loading' ? 'Sending…' : 'LET\u2019S PLAY!'}
                    </button>
                    {status === 'error' && (
                      <p className="formerr" role="alert">
                        That didn&apos;t save. Please try once more. If it keeps happening, message us on WhatsApp{needsPay ? ' and don\u2019t pay again' : ''}.
                      </p>
                    )}
                    <p className="tiny">We&apos;ll confirm your spot on WhatsApp.</p>
                  </div>
                </form>
              )}
            </div>
          </>
        )}
      </main>

      <footer>
        <div className="col">
          <div className="fnav">
            <Link href="/">Home</Link>
            <Link href="/about">About</Link>
            <Link href="/terms">Terms &amp; Conditions</Link>
            <a href="mailto:wearemusawwir@gmail.com">Contact</a>
          </div>
          <small>© {new Date().getFullYear()} 3 AM Ideas, Bangalore</small>
        </div>
      </footer>
    </div>
  );
}