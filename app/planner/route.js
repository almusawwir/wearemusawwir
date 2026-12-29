// 3amideas.club/planner
import html from './planner-html';

export const dynamic = 'force-static';

export function GET() {
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow', // open to anyone with the link, but kept out of Google
    },
  });
}
