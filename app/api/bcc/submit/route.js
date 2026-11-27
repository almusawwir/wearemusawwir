import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// Your BCC Registrations script URL (ends in /exec). Server only, never shown to visitors.
const SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbzdPaZE_iwEtBfFz7t5cL8oxOitXL_CCSKiNCO9PR9UVFJN89b6zqq-2TC_sJZtSSr6/exec';

export async function POST(request) {
  if (!SCRIPT_URL || SCRIPT_URL.includes('PASTE_')) {
    return NextResponse.json({ ok: false, error: 'Form not configured' }, { status: 500 });
  }

  let body = '';
  try { body = await request.text(); } catch {
    return NextResponse.json({ ok: false, error: 'Bad request' }, { status: 400 });
  }
  if (!body || body.length > 4000000) {
    return NextResponse.json({ ok: false, error: 'Too large' }, { status: 413 });
  }

  try {
    const res = await fetch(SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body,
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(25000),
    });
    const text = (await res.text()).trim();

    // The script replies with exactly "ok" only after the row is saved
    if (res.ok && text === 'ok') return NextResponse.json({ ok: true });

    console.error('BCC script replied', res.status, text.slice(0, 300));
    const error = res.status === 404 ? 'Form link not found' : 'Could not save';
    return NextResponse.json({ ok: false, error }, { status: 502 });
  } catch (err) {
    console.error('BCC submit failed', err);
    return NextResponse.json({ ok: false, error: 'Could not reach Google' }, { status: 502 });
  }
}