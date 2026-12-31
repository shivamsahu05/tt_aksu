import React, { useState } from 'react';

/**
 * Admin-style interactive KPI stat card with gradient icon badge, hover lift,
 * corner glow blob, bottom accent bar, and light/dark theme variable support.
 */
const InteractiveStatCard = ({
    icon,
    label,
    value,
    valueSuffix,
    sub,
    gradient = 'linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)',
    shadow = 'rgba(99, 102, 241, 0.30)',
    dotColor = 'var(--success)',
    valueFontSize = '28px',
    active = false,
    onClick,
}) => {
    const [isHovered, setIsHovered] = useState(false);
    const elevated = isHovered || active;

    return (
        <div
            role={onClick ? 'button' : undefined}
            tabIndex={onClick ? 0 : undefined}
            onClick={onClick}
            onKeyDown={onClick ? (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onClick(e);
                }
            } : undefined}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            style={{
                background: 'var(--app-surface)',
                border: '1px solid var(--app-border)',
                borderBottom: elevated ? '1px solid transparent' : '1px solid var(--app-border)',
                borderRadius: '16px',
                padding: '18px 20px',
                boxShadow: elevated
                    ? `0 14px 30px -8px ${shadow}, 0 4px 12px -4px ${shadow}`
                    : 'var(--shadow-sm)',
                transition: 'all 250ms cubic-bezier(0.4, 0, 0.2, 1)',
                height: '100%',
                position: 'relative',
                overflow: 'hidden',
                transform: elevated ? 'translateY(-4px)' : 'translateY(0)',
                cursor: onClick ? 'pointer' : 'default',
            }}
        >
            {/* Bottom gradient accent bar on hover / active */}
            <div
                style={{
                    position: 'absolute',
                    bottom: 0,
                    left: 0,
                    right: 0,
                    height: '3.5px',
                    background: gradient,
                    opacity: elevated ? 1 : 0,
                    transform: elevated ? 'scaleX(1)' : 'scaleX(0)',
                    transformOrigin: 'center',
                    transition: 'all 280ms cubic-bezier(0.4, 0, 0.2, 1)',
                    boxShadow: `0 -2px 10px ${shadow}`,
                }}
            />

            {/* Soft top-right corner gradient glow */}
            <div
                style={{
                    position: 'absolute',
                    top: '-22px',
                    right: '-22px',
                    width: '92px',
                    height: '92px',
                    borderRadius: '50%',
                    background: gradient,
                    opacity: elevated ? 0.18 : 0.09,
                    filter: 'blur(12px)',
                    transition: 'opacity 250ms ease, transform 250ms ease',
                    transform: elevated ? 'scale(1.12)' : 'scale(1)',
                }}
            />

            {/* Interactive gradient icon box */}
            <div
                style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: gradient,
                    boxShadow: elevated ? `0 8px 22px ${shadow}` : `0 6px 16px ${shadow}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#ffffff',
                    fontSize: '18px',
                    marginBottom: '14px',
                    flexShrink: 0,
                    transition: 'transform 250ms cubic-bezier(0.4, 0, 0.2, 1), box-shadow 250ms ease',
                    transform: elevated ? 'scale(1.08) rotate(-3deg)' : 'scale(1) rotate(0deg)',
                }}
            >
                <i className={`bi ${icon}`} />
            </div>

            {/* Uppercase tracking label */}
            <div
                style={{
                    fontSize: '11.5px',
                    fontWeight: 600,
                    letterSpacing: '0.06em',
                    textTransform: 'uppercase',
                    color: 'var(--text-secondary)',
                    marginBottom: '6px',
                }}
            >
                {label}
            </div>

            {/* Primary value + optional suffix */}
            <div
                className="d-flex align-items-baseline flex-wrap gap-2"
                style={{
                    fontFamily: 'Outfit, sans-serif',
                    fontSize: valueFontSize,
                    fontWeight: 700,
                    color: 'var(--text-primary)',
                    lineHeight: 1.1,
                    marginBottom: sub ? '8px' : 0,
                }}
            >
                <span>{value ?? <span style={{ fontSize: '20px', opacity: 0.35 }}>—</span>}</span>
                {valueSuffix && (
                    <span style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-secondary)' }}>
                        {valueSuffix}
                    </span>
                )}
            </div>

            {/* Optional bottom sub-label with dot */}
            {sub && (
                <div
                    style={{
                        fontSize: '11.5px',
                        fontWeight: 500,
                        color: 'var(--text-secondary)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                    }}
                >
                    <span
                        style={{
                            display: 'inline-block',
                            width: '6px',
                            height: '6px',
                            borderRadius: '50%',
                            background: dotColor,
                            flexShrink: 0,
                        }}
                    />
                    <span>{sub}</span>
                </div>
            )}
        </div>
    );
};

export default InteractiveStatCard;
