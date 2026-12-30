// Title and picture people see when you share the link on WhatsApp or Instagram
const title = 'TAMASHA: Come play a part | 3 AM Ideas';
const description = 'You might arrive as a stranger. You might leave with a story worth telling. No experience needed.';
const images = ['/images/tamashathumb.png'];

export const metadata = {
  metadataBase: new URL('https://www.3amideas.club'),
  title,
  description,
  openGraph: { title, description, images, url: '/tamasha-join', siteName: '3 AM Ideas', type: 'website' },
  twitter: { card: 'summary_large_image', title, description, images },
};

export default function TamashaJoinLayout({ children }) {
  return children;
}