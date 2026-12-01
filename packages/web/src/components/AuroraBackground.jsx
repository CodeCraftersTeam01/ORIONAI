import React from 'react';

const COSMIC_STARS = [
  { left: '14%', top: '16%', size: 2, delay: '0s', duration: '5.6s' },
  { left: '26%', top: '32%', size: 1.5, delay: '1.1s', duration: '6.8s' },
  { left: '39%', top: '14%', size: 2, delay: '0.6s', duration: '7.4s' },
  { left: '61%', top: '17%', size: 2, delay: '1.9s', duration: '6.2s' },
  { left: '76%', top: '24%', size: 1.5, delay: '0.4s', duration: '5.9s' },
  { left: '88%', top: '40%', size: 2, delay: '2.2s', duration: '7.1s' },
  { left: '19%', top: '68%', size: 2, delay: '1.4s', duration: '6.4s' },
  { left: '32%', top: '82%', size: 2.5, delay: '0.3s', duration: '7.8s' },
  { left: '49%', top: '76%', size: 1.5, delay: '2.6s', duration: '5.6s' },
  { left: '68%', top: '72%', size: 2, delay: '0.9s', duration: '6.7s' },
  { left: '83%', top: '79%', size: 2.5, delay: '1.7s', duration: '7.2s' },
  { left: '92%', top: '64%', size: 1.5, delay: '2.9s', duration: '6.1s' },
  { left: '11%', top: '48%', size: 1.5, delay: '2.1s', duration: '6.5s' },
  { left: '54%', top: '10%', size: 2, delay: '0.8s', duration: '7.6s' },
];

/**
 * AuroraBackground — Cosmic Horizon Aurora & Dot-Mesh Backdrop
 * GPU-composited radial gradients + masked dot mesh + subtle starfield matching ORION WEB.
 */
export default function AuroraBackground({
  active = true,
  inChat = false,
  theme = 'dark',
  isVoiceCalling = false,
  audioLevel = 0,
  isThinking = false,
  isSpeaking = false,
}) {
  const clampedAudio = Math.max(0, Math.min(1, Number(audioLevel) || 0));
  const voiceBoost = isVoiceCalling
    ? Number((1 + clampedAudio * 0.45 + (isThinking ? 0.14 : 0) + (isSpeaking ? 0.18 : 0)).toFixed(3))
    : 1;

  return (
    <div
      className={`tryliner-aurora-wrapper ${active ? 'visible' : 'hidden'} ${inChat ? 'in-chat' : 'in-home'} ${
        isVoiceCalling ? 'in-voice-call' : ''
      } ${theme === 'light' ? 'is-light' : 'is-dark'}`}
      style={{ '--voice-boost': voiceBoost }}
      aria-hidden="true"
    >
      <div className="orion-cosmic-bg" />
      <div className="orion-cosmic-ribbon" />
      <div className="orion-cosmic-mesh" />
      <div className="orion-cosmic-stars">
        {COSMIC_STARS.map((star, idx) => (
          <span
            key={idx}
            className="orion-cosmic-star"
            style={{
              left: star.left,
              top: star.top,
              width: star.size,
              height: star.size,
              animationDelay: star.delay,
              animationDuration: star.duration,
            }}
          />
        ))}
      </div>
    </div>
  );
}
