'use client';

import { SiInstagram, SiYoutube, SiTiktok, SiFacebook, SiReddit, SiTumblr } from 'react-icons/si';
import { FaLinkedin } from 'react-icons/fa6';

// Placeholder destinations only — same convention as Brad's Art Gallery:
// Instagram/YouTube/TikTok/Facebook are "muted" (shown, not clickable)
// until real business-page links are supplied; Reddit/Tumblr/LinkedIn
// point at each platform's generic homepage and stay open.
const SOCIAL_LINKS: Array<{
  label: string;
  href: string;
  muted: boolean;
  Icon: React.ComponentType<{ size?: number }>;
}> = [
  { label: 'Instagram', href: 'https://www.instagram.com', muted: true, Icon: SiInstagram },
  { label: 'YouTube', href: 'https://www.youtube.com', muted: true, Icon: SiYoutube },
  { label: 'TikTok', href: 'https://www.tiktok.com', muted: true, Icon: SiTiktok },
  { label: 'Facebook', href: 'https://www.facebook.com', muted: true, Icon: SiFacebook },
  { label: 'Reddit', href: 'https://www.reddit.com', muted: false, Icon: SiReddit },
  { label: 'Tumblr', href: 'https://www.tumblr.com', muted: false, Icon: SiTumblr },
  { label: 'LinkedIn', href: 'https://www.linkedin.com', muted: false, Icon: FaLinkedin },
];

export default function SocialRow() {
  return (
    <div className="vq-social-row">
      {SOCIAL_LINKS.map(({ label, href, muted, Icon }) =>
        muted ? (
          <span
            key={label}
            className="vq-social-icon vq-social-icon--muted"
            aria-label={`${label} (coming soon)`}
            title={`${label} — coming soon`}
          >
            <Icon size={16} />
          </span>
        ) : (
          <a
            key={label}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={label}
            className="vq-social-icon"
          >
            <Icon size={16} />
          </a>
        )
      )}
    </div>
  );
}
