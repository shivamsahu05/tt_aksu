import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { Helmet } from 'react-helmet-async';
import logoImg from '../../assets/logo.png';

const maskEmail = (email) => {
    if (!email || !email.includes('@')) return email || '';
    const [local, domain] = email.split('@');
    if (local.length <= 2) {
        return `${local[0] || ''}...@${domain}`;
    }
    if (local.length <= 4) {
        return `${local.slice(0, 1)}...${local.slice(-1)}@${domain}`;
    }
    return `${local.slice(0, 2)}.....${local.slice(-2)}@${domain}`;
};

const maskPhone = (phone) => {
    if (!phone) return 'Registered Mobile';
    const clean = String(phone).replace(/\D/g, '').slice(-10);
    if (clean.length < 10) return phone;
    return `+91 ******${clean.slice(-4)}`;
};

const Login = () => {
    const { login, verifyOtp, sendOtp } = useAuth();
    const navigate = useNavigate();

    // Form credentials
    const [formData, setFormData] = useState({ username: '', password: '' });
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);

    // Multi-step authentication flow: 'LOGIN' -> 'CHOOSE_CHANNEL' -> 'OTP'
    const [step, setStep] = useState('LOGIN');

    // OTP Metadata
    const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
    const [otp, setOtp] = useState('');
    const [otpUserRole, setOtpUserRole] = useState('');
    const [userEmail, setUserEmail] = useState('');
    const [userMobile, setUserMobile] = useState('');
    const [availableChannels, setAvailableChannels] = useState([]);
    const [channelStatus, setChannelStatus] = useState({});

    // Default channel: Email has #1 priority
    const [selectedChannel, setSelectedChannel] = useState('email');
    const [otpMessage, setOtpMessage] = useState('');

    // Timer States
    const [timeLeft, setTimeLeft] = useState(600); // 10 minutes (600s)
    const [resendCooldown, setResendCooldown] = useState(60); // 60s cooldown

    // Ref array for 6 separate OTP input boxes
    const otpInputRefs = useRef([]);

    // 10-Minute Expiry Countdown
    useEffect(() => {
        let timer;
        if (step === 'OTP' && timeLeft > 0) {
            timer = setInterval(() => setTimeLeft(prev => prev - 1), 1000);
        }
        return () => clearInterval(timer);
    }, [step, timeLeft]);

    // 60-Second Resend Countdown
    useEffect(() => {
        let cooldownTimer;
        if (step === 'OTP' && resendCooldown > 0) {
            cooldownTimer = setInterval(() => setResendCooldown(prev => prev - 1), 1000);
        }
        return () => clearInterval(cooldownTimer);
    }, [step, resendCooldown]);

    // Auto-focus first OTP box when entering OTP step
    useEffect(() => {
        if (step === 'OTP') {
            setOtpDigits(['', '', '', '', '', '']);
            setOtp('');
            setTimeout(() => {
                otpInputRefs.current[0]?.focus();
            }, 100);
        }
    }, [step]);

    const formatTime = (seconds) => {
        const m = Math.floor(seconds / 60);
        const s = seconds % 60;
        return `${m}:${s < 10 ? '0' : ''}${s}`;
    };

    const handleChange = (e) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    // ==========================================
    // STEP 1: SUBMIT USERNAME & PASSWORD
    // ==========================================
    const handleLoginSubmit = async (e) => {
        e.preventDefault();
        if (!formData.username || !formData.password) return;

        setLoading(true);
        const result = await login(formData.username, formData.password);
        setLoading(false);

        if (result && result.requiresOtp) {
            const channels = result.availableChannels || [];
            setAvailableChannels(channels);
            setChannelStatus(result.channelStatus || {});
            setOtpUserRole(result.role || '');
            setUserEmail(result.email || '');
            setUserMobile(result.mobile || '');

            // Priority 1: Email, Priority 2: SMS, Priority 3: WhatsApp
            if (channels.includes('email')) {
                setSelectedChannel('email');
            } else if (channels.includes('sms')) {
                setSelectedChannel('sms');
            } else if (channels.includes('whatsapp')) {
                setSelectedChannel('whatsapp');
            } else {
                setSelectedChannel('email');
            }

            setStep('CHOOSE_CHANNEL');
            setFormData(prev => ({ ...prev, password: '' })); // Clear password
        } else if (result && result.success) {
            navigate('/dashboard');
        }
    };

    // ==========================================
    // STEP 2: DISPATCH OTP TO SELECTED CHANNEL
    // ==========================================
    const handleSendOtp = async (e) => {
        if (e) e.preventDefault();
        if (!selectedChannel) return;

        setLoading(true);
        const result = await sendOtp(formData.username, selectedChannel);
        setLoading(false);

        if (result && result.success) {
            setOtpMessage(result.message || 'OTP dispatched successfully.');
            setStep('OTP');
            setTimeLeft(600);
            setResendCooldown(60);
        }
    };

    // Resend OTP
    const handleResendOtp = async () => {
        if (resendCooldown > 0 || loading) return;
        setLoading(true);
        const result = await sendOtp(formData.username, selectedChannel);
        setLoading(false);

        if (result && result.success) {
            setOtpMessage(result.message || 'New OTP sent successfully.');
            setResendCooldown(60);
            setTimeLeft(600);
            setOtpDigits(['', '', '', '', '', '']);
            setOtp('');
            setTimeout(() => {
                otpInputRefs.current[0]?.focus();
            }, 100);
        }
    };

    // ==========================================
    // 6-DIGIT OTP INPUT HANDLERS
    // ==========================================
    const handleDigitChange = (index, value) => {
        const clean = value.replace(/\D/g, '');
        if (!clean) {
            const next = [...otpDigits];
            next[index] = '';
            setOtpDigits(next);
            setOtp(next.join(''));
            return;
        }

        if (clean.length > 1) {
            handlePasteCode(clean);
            return;
        }

        const next = [...otpDigits];
        next[index] = clean.slice(-1);
        setOtpDigits(next);
        setOtp(next.join(''));

        // Advance to next input
        if (index < 5 && clean) {
            otpInputRefs.current[index + 1]?.focus();
        }
    };

    const handleKeyDown = (index, e) => {
        if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
            otpInputRefs.current[index - 1]?.focus();
        } else if (e.key === 'ArrowLeft' && index > 0) {
            otpInputRefs.current[index - 1]?.focus();
        } else if (e.key === 'ArrowRight' && index < 5) {
            otpInputRefs.current[index + 1]?.focus();
        }
    };

    const handlePaste = (e) => {
        e.preventDefault();
        const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
        if (pasted) {
            handlePasteCode(pasted);
        }
    };

    const handlePasteCode = (code) => {
        const next = ['', '', '', '', '', ''];
        for (let i = 0; i < code.length && i < 6; i++) {
            next[i] = code[i];
        }
        setOtpDigits(next);
        setOtp(next.join(''));
        const nextFocus = Math.min(code.length, 5);
        otpInputRefs.current[nextFocus]?.focus();
    };

    // ==========================================
    // STEP 3: VERIFY OTP & COMPLETE LOGIN
    // ==========================================
    const handleVerifyOtp = async (e) => {
        if (e) e.preventDefault();
        const code = otpDigits.join('');
        if (code.length !== 6) return;

        setLoading(true);
        const success = await verifyOtp(formData.username, code);
        setLoading(false);

        if (success) {
            navigate('/dashboard');
        }
    };

    return (
        <div style={{
            minHeight: '100vh',
            display: 'flex',
            background: 'var(--app-bg)'
        }}>
            <Helmet>
                <title>AKS University Timetable Management System (AKSU TTMS) | Login — HackVitraSec Solutions</title>
                <meta name="description" content="Official Smart Timetable Management System (AKSU TTMS) for AKS University, Satna. Access conflict-free class schedules, smart classroom and lab allocation, faculty timetables, and academic reports. Designed & developed by HackVitraSec Solutions." />
                <meta name="keywords" content="AKS University Timetable, AKSU TTMS, AKS University Satna, Smart Timetable Management System, HackVitraSec Solutions, Academic Scheduling Portal, Faculty Timetable AKSU" />
                <link rel="canonical" href="https://timetable-aksu.hackvitrasec.com/login" />
                <meta property="og:title" content="AKS University Timetable Management System | HackVitraSec Solutions" />
                <meta property="og:description" content="Official Smart Timetable & Academic Scheduling Portal for AKS University, Satna — Designed & Developed by HackVitraSec Solutions." />
                <meta property="og:url" content="https://timetable-aksu.hackvitrasec.com/login" />
                <meta name="twitter:title" content="AKS University Timetable Management System | HackVitraSec Solutions" />
                <meta name="twitter:description" content="Official Smart Timetable & Academic Scheduling Portal for AKS University, Satna — Designed & Developed by HackVitraSec Solutions." />
            </Helmet>

            {/* Left Panel - Branding */}
            <div style={{
                flex: '0 0 44%',
                background: 'linear-gradient(135deg, #1e1b4b 0%, #312e81 40%, #4c1d95 80%, #6366f1 100%)',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                padding: '40px',
                position: 'relative',
                overflow: 'hidden'
            }} className="d-none d-lg-flex">
                <div style={{
                    position: 'absolute', top: '-60px', right: '-60px',
                    width: '280px', height: '280px', borderRadius: '50%',
                    background: 'rgba(255,255,255,0.04)'
                }} />
                <div style={{
                    position: 'absolute', bottom: '-80px', left: '-40px',
                    width: '320px', height: '320px', borderRadius: '50%',
                    background: 'rgba(255,255,255,0.04)'
                }} />

                {/* Logo */}
                <div style={{ position: 'relative', zIndex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{
                            width: '48px', height: '48px',
                            background: '#fff',
                            borderRadius: '12px',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            boxShadow: '0 4px 12px rgba(0,0,0,0.1)'
                        }}>
                            <img src={logoImg} alt="AKS Logo" style={{ width: '36px', height: '36px', objectFit: 'contain' }} />
                        </div>
                        <div>
                            <div style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 700, fontSize: '20px', color: '#fff' }}>AKS University</div>
                            <div style={{ fontSize: '11.5px', color: 'rgba(255,255,255,0.7)', marginTop: '1px' }}>Timetable Management System</div>
                        </div>
                    </div>
                </div>

                {/* Center Content */}
                <div style={{ position: 'relative', zIndex: 1 }}>
                    <div style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        background: 'rgba(255,255,255,0.1)',
                        border: '1px solid rgba(255,255,255,0.15)',
                        borderRadius: '6px',
                        padding: '4px 12px',
                        marginBottom: '20px'
                    }}>
                        <div style={{ width: '6px', height: '6px', background: '#4ade80', borderRadius: '50%' }} />
                        <span style={{ fontSize: '11.5px', color: 'rgba(255,255,255,0.85)', fontWeight: 500 }}>AKS University • Academic Portal</span>
                    </div>
                    <h1 style={{
                        fontFamily: 'Outfit, sans-serif',
                        fontSize: '36px', fontWeight: 700, color: '#fff',
                        lineHeight: 1.2, marginBottom: '16px'
                    }}>
                        Smart Timetable<br />
                        <span style={{ color: 'rgba(196, 181, 253, 1)' }}>Management</span>
                    </h1>
                    <p style={{ color: 'rgba(255,255,255,0.72)', fontSize: '14px', lineHeight: 1.7, maxWidth: '360px' }}>
                        An intelligent academic scheduling platform for AKS University, Satna — engineered for conflict-free timetables, smart classroom &amp; lab allocation, and seamless department coordination.
                    </p>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '28px' }}>
                        {[
                            { icon: 'bi-calendar2-check', label: 'Conflict-Free Scheduling' },
                            { icon: 'bi-building-check', label: 'Smart Room & Lab Allocation' },
                            { icon: 'bi-diagram-3', label: 'Multi-Department Sync' },
                            { icon: 'bi-shield-lock', label: 'Role-Based Access' }
                        ].map(f => (
                            <div key={f.label} style={{
                                background: 'rgba(255,255,255,0.08)',
                                border: '1px solid rgba(255,255,255,0.14)',
                                borderRadius: '6px',
                                padding: '5px 12px',
                                fontSize: '12px', color: 'rgba(255,255,255,0.88)'
                            }}>
                                <i className={`bi ${f.icon} me-1`} style={{ color: '#a5b4fc', fontSize: '11px' }} />
                                {f.label}
                            </div>
                        ))}
                    </div>
                </div>

                {/* Bottom */}
                <div style={{ position: 'relative', zIndex: 1, color: 'rgba(255,255,255,0.4)', fontSize: '12px' }}>
                    Designed & Developed by <a href="https://hackvitrasec.com/" target="_blank" rel="noopener noreferrer" style={{ color: 'rgba(255,255,255,0.8)', textDecoration: 'none', fontWeight: '500' }}>HackVitraSec Solutions</a>
                </div>
            </div>

            {/* Right Panel - Flow */}
            <div style={{
                flex: 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '40px 24px'
            }}>
                <div style={{ width: '100%', maxWidth: '420px' }}>
                    {/* Mobile Logo */}
                    <div className="d-lg-none text-center mb-4">
                        <div style={{
                            width: '50px', height: '50px',
                            background: 'linear-gradient(135deg, #6366f1, #4338ca)',
                            borderRadius: '14px',
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            marginBottom: '12px',
                            boxShadow: '0 8px 24px rgba(99,102,241,0.35)'
                        }}>
                            <img src={logoImg} alt="Logo" style={{ width: '32px', height: '32px', objectFit: 'contain' }} />
                        </div>
                        <div style={{ fontFamily: 'Outfit, sans-serif', fontWeight: 700, fontSize: '20px', color: 'var(--text-primary)' }}>AKS University</div>
                        <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Timetable Management System</div>
                    </div>

                    {/* ========================================================== */}
                    {/* STEP 1: USERNAME & PASSWORD LOGIN FORM                     */}
                    {/* ========================================================== */}
                    {step === 'LOGIN' && (
                        <div>
                            <div style={{ marginBottom: '28px' }}>
                                <h2 style={{
                                    fontFamily: 'Outfit, sans-serif',
                                    fontSize: '26px', fontWeight: 700,
                                    color: 'var(--text-primary)', marginBottom: '6px'
                                }}>
                                    Welcome back
                                </h2>
                                <p style={{ color: 'var(--text-muted)', fontSize: '14px', margin: 0 }}>
                                    Sign in to your account to continue
                                </p>
                            </div>

                            <form onSubmit={handleLoginSubmit}>
                                {/* Username */}
                                <div style={{ marginBottom: '18px' }}>
                                    <label className="form-label" style={{ display: 'block', marginBottom: '6px', fontWeight: 500 }}>
                                        Username
                                    </label>
                                    <div style={{ position: 'relative' }}>
                                        <i className="bi bi-person" style={{
                                            position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)',
                                            color: 'var(--text-muted)', fontSize: '16px', pointerEvents: 'none'
                                        }} />
                                        <input
                                            type="text"
                                            className="form-control"
                                            name="username"
                                            placeholder="Enter your username"
                                            value={formData.username}
                                            onChange={handleChange}
                                            required
                                            autoFocus
                                            style={{ paddingLeft: '40px', height: '44px', borderRadius: '8px' }}
                                        />
                                    </div>
                                </div>

                                {/* Password */}
                                <div style={{ marginBottom: '26px' }}>
                                    <label className="form-label" style={{ display: 'block', marginBottom: '6px', fontWeight: 500 }}>
                                        Password
                                    </label>
                                    <div style={{ position: 'relative' }}>
                                        <i className="bi bi-lock" style={{
                                            position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)',
                                            color: 'var(--text-muted)', fontSize: '16px', pointerEvents: 'none'
                                        }} />
                                        <input
                                            type={showPassword ? 'text' : 'password'}
                                            className="form-control"
                                            name="password"
                                            placeholder="Enter your password"
                                            value={formData.password}
                                            onChange={handleChange}
                                            required
                                            style={{ paddingLeft: '40px', paddingRight: '42px', height: '44px', borderRadius: '8px' }}
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setShowPassword(!showPassword)}
                                            style={{
                                                position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)',
                                                background: 'none', border: 'none', cursor: 'pointer',
                                                color: 'var(--text-muted)', padding: '4px', fontSize: '16px'
                                            }}
                                        >
                                            <i className={`bi ${showPassword ? 'bi-eye-slash' : 'bi-eye'}`} />
                                        </button>
                                    </div>
                                </div>

                                {/* Submit Button */}
                                <button
                                    type="submit"
                                    className="btn btn-primary"
                                    disabled={loading}
                                    style={{
                                        width: '100%',
                                        height: '44px',
                                        fontSize: '14.5px',
                                        fontWeight: 600,
                                        borderRadius: '8px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px'
                                    }}
                                >
                                    {loading ? (
                                        <>
                                            <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                                            <span>Signing in...</span>
                                        </>
                                    ) : (
                                        <>
                                            <span>Sign In</span>
                                            <i className="bi bi-arrow-right-short" style={{ fontSize: '18px' }} />
                                        </>
                                    )}
                                </button>
                            </form>
                        </div>
                    )}

                    {/* ========================================================== */}
                    {/* STEP 2: CHOOSE OTP CHANNEL (1. Email, 2. SMS, 3. WhatsApp) */}
                    {/* ========================================================== */}
                    {step === 'CHOOSE_CHANNEL' && (
                        <div>
                            <div style={{ marginBottom: '22px' }}>
                                <div style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    padding: '3px 10px',
                                    borderRadius: '6px',
                                    background: 'rgba(99, 102, 241, 0.1)',
                                    color: '#4338ca',
                                    fontSize: '11.5px',
                                    fontWeight: 600,
                                    marginBottom: '8px'
                                }}>
                                    <i className="bi bi-shield-lock-fill"></i>
                                    <span>{otpUserRole === 'FACULTY' ? 'Delegated Faculty Verification' : '2-Step Admin Verification'}</span>
                                </div>
                                <h2 style={{
                                    fontFamily: 'Outfit, sans-serif',
                                    fontSize: '22px', fontWeight: 700,
                                    color: 'var(--text-primary)', marginBottom: '6px'
                                }}>
                                    Choose OTP Delivery Method
                                </h2>
                                <p style={{ color: 'var(--text-muted)', fontSize: '13px', margin: 0 }}>
                                    {otpUserRole === 'FACULTY'
                                        ? 'Your account has delegated portal permissions. Select your preferred channel to receive your 6-digit verification code:'
                                        : 'Select your preferred channel to receive your 6-digit verification code:'}
                                </p>
                            </div>

                            <div className="d-flex flex-column gap-2 mb-4">
                                {/* PRIORITY 1: EMAIL OTP */}
                                {(() => {
                                    const isEmailAvailable = availableChannels.includes('email');
                                    const isSel = selectedChannel === 'email' && isEmailAvailable;
                                    return (
                                        <button
                                            type="button"
                                            disabled={!isEmailAvailable}
                                            onClick={() => isEmailAvailable && setSelectedChannel('email')}
                                            style={{
                                                textAlign: 'left',
                                                padding: '14px 16px',
                                                borderRadius: '12px',
                                                border: isSel ? '2px solid #4f46e5' : '1px solid #e2e8f0',
                                                background: isSel ? 'linear-gradient(135deg, rgba(99, 102, 241, 0.06), rgba(79, 70, 229, 0.03))' : isEmailAvailable ? '#ffffff' : '#f8fafc',
                                                boxShadow: isSel ? '0 4px 14px rgba(79, 70, 229, 0.12)' : '0 1px 2px rgba(15, 23, 42, 0.03)',
                                                cursor: isEmailAvailable ? 'pointer' : 'not-allowed',
                                                opacity: isEmailAvailable ? 1 : 0.72,
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '14px',
                                                transition: 'all 0.18s ease'
                                            }}
                                        >
                                            <div style={{
                                                width: '42px', height: '42px',
                                                borderRadius: '10px',
                                                background: isSel ? '#4f46e5' : (isEmailAvailable ? '#eef2ff' : '#f1f5f9'),
                                                color: isSel ? '#ffffff' : (isEmailAvailable ? '#4f46e5' : '#94a3b8'),
                                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                fontSize: '19px',
                                                flexShrink: 0
                                            }}>
                                                <i className="bi bi-envelope-fill"></i>
                                            </div>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-primary)' }}>
                                                        Email OTP
                                                    </span>
                                                    {isEmailAvailable ? (
                                                        <span style={{ fontSize: '10.5px', background: '#dcfce7', color: '#166534', border: '1px solid #bbf7d0', padding: '1px 8px', borderRadius: '999px', fontWeight: 600 }}>
                                                            Recommended • Active
                                                        </span>
                                                    ) : (
                                                        <span style={{ fontSize: '10.5px', background: '#f1f5f9', color: '#64748b', border: '1px solid #e2e8f0', padding: '1px 8px', borderRadius: '999px', fontWeight: 600 }}>
                                                            <i className="bi bi-slash-circle me-1"></i>Turned Off
                                                        </span>
                                                    )}
                                                </div>
                                                <div style={{ fontSize: '12px', color: isEmailAvailable ? '#475569' : '#94a3b8', marginTop: '3px' }}>
                                                    {isEmailAvailable
                                                        ? <>Send 6-digit code to <strong style={{ color: '#1e293b' }}>{maskEmail(userEmail)}</strong></>
                                                        : 'Email OTP is currently disabled by administrator'}
                                                </div>
                                            </div>
                                            <div style={{ fontSize: '19px', color: isSel ? '#4f46e5' : '#cbd5e1', flexShrink: 0 }}>
                                                <i className={`bi ${isSel ? 'bi-check-circle-fill' : 'bi-circle'}`}></i>
                                            </div>
                                        </button>
                                    );
                                })()}

                                {/* PRIORITY 2: SMS OTP */}
                                {(() => {
                                    const isSmsAvailable = availableChannels.includes('sms');
                                    const isSel = selectedChannel === 'sms' && isSmsAvailable;
                                    return (
                                        <button
                                            type="button"
                                            disabled={!isSmsAvailable}
                                            onClick={() => isSmsAvailable && setSelectedChannel('sms')}
                                            style={{
                                                textAlign: 'left',
                                                padding: '14px 16px',
                                                borderRadius: '12px',
                                                border: isSel ? '2px solid #2563eb' : '1px solid #e2e8f0',
                                                background: isSel ? 'linear-gradient(135deg, rgba(37, 99, 235, 0.06), rgba(37, 99, 235, 0.02))' : isSmsAvailable ? '#ffffff' : '#f8fafc',
                                                boxShadow: isSel ? '0 4px 14px rgba(37, 99, 235, 0.12)' : '0 1px 2px rgba(15, 23, 42, 0.03)',
                                                cursor: isSmsAvailable ? 'pointer' : 'not-allowed',
                                                opacity: isSmsAvailable ? 1 : 0.72,
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '14px',
                                                transition: 'all 0.18s ease'
                                            }}
                                        >
                                            <div style={{
                                                width: '42px', height: '42px',
                                                borderRadius: '10px',
                                                background: isSel ? '#2563eb' : (isSmsAvailable ? '#eff6ff' : '#f1f5f9'),
                                                color: isSel ? '#ffffff' : (isSmsAvailable ? '#2563eb' : '#94a3b8'),
                                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                fontSize: '19px',
                                                flexShrink: 0
                                            }}>
                                                <i className="bi bi-chat-dots-fill"></i>
                                            </div>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-primary)' }}>
                                                        SMS OTP
                                                    </span>
                                                    {isSmsAvailable ? (
                                                        <span style={{ fontSize: '10.5px', background: '#dcfce7', color: '#166534', border: '1px solid #bbf7d0', padding: '1px 8px', borderRadius: '999px', fontWeight: 600 }}>
                                                            Active
                                                        </span>
                                                    ) : (
                                                        <span style={{ fontSize: '10.5px', background: '#f1f5f9', color: '#64748b', border: '1px solid #e2e8f0', padding: '1px 8px', borderRadius: '999px', fontWeight: 600 }}>
                                                            <i className="bi bi-slash-circle me-1"></i>Turned Off
                                                        </span>
                                                    )}
                                                </div>
                                                <div style={{ fontSize: '12px', color: isSmsAvailable ? '#475569' : '#94a3b8', marginTop: '3px' }}>
                                                    {isSmsAvailable
                                                        ? <>Instant SMS to <strong style={{ color: '#1e293b' }}>{maskPhone(userMobile)}</strong></>
                                                        : 'SMS OTP channel is currently disabled in Admin Settings'}
                                                </div>
                                            </div>
                                            <div style={{ fontSize: '19px', color: isSel ? '#2563eb' : '#cbd5e1', flexShrink: 0 }}>
                                                <i className={`bi ${isSel ? 'bi-check-circle-fill' : 'bi-circle'}`}></i>
                                            </div>
                                        </button>
                                    );
                                })()}

                                {/* PRIORITY 3: WHATSAPP OTP */}
                                {(() => {
                                    const isWaAvailable = availableChannels.includes('whatsapp');
                                    const isSel = selectedChannel === 'whatsapp' && isWaAvailable;
                                    return (
                                        <button
                                            type="button"
                                            disabled={!isWaAvailable}
                                            onClick={() => isWaAvailable && setSelectedChannel('whatsapp')}
                                            style={{
                                                textAlign: 'left',
                                                padding: '14px 16px',
                                                borderRadius: '12px',
                                                border: isSel ? '2px solid #16a34a' : '1px solid #e2e8f0',
                                                background: isSel ? 'linear-gradient(135deg, rgba(22, 163, 74, 0.06), rgba(22, 163, 74, 0.02))' : isWaAvailable ? '#ffffff' : '#f8fafc',
                                                boxShadow: isSel ? '0 4px 14px rgba(22, 163, 74, 0.12)' : '0 1px 2px rgba(15, 23, 42, 0.03)',
                                                cursor: isWaAvailable ? 'pointer' : 'not-allowed',
                                                opacity: isWaAvailable ? 1 : 0.72,
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '14px',
                                                transition: 'all 0.18s ease'
                                            }}
                                        >
                                            <div style={{
                                                width: '42px', height: '42px',
                                                borderRadius: '10px',
                                                background: isSel ? '#16a34a' : (isWaAvailable ? '#f0fdf4' : '#f1f5f9'),
                                                color: isSel ? '#ffffff' : (isWaAvailable ? '#16a34a' : '#94a3b8'),
                                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                fontSize: '19px',
                                                flexShrink: 0
                                            }}>
                                                <i className="bi bi-whatsapp"></i>
                                            </div>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    <span style={{ fontWeight: 600, fontSize: '14px', color: 'var(--text-primary)' }}>
                                                        WhatsApp OTP
                                                    </span>
                                                    {isWaAvailable ? (
                                                        <span style={{ fontSize: '10.5px', background: '#dcfce7', color: '#166534', border: '1px solid #bbf7d0', padding: '1px 8px', borderRadius: '999px', fontWeight: 600 }}>
                                                            Active
                                                        </span>
                                                    ) : (
                                                        <span style={{ fontSize: '10.5px', background: '#f1f5f9', color: '#64748b', border: '1px solid #e2e8f0', padding: '1px 8px', borderRadius: '999px', fontWeight: 600 }}>
                                                            <i className="bi bi-slash-circle me-1"></i>Turned Off
                                                        </span>
                                                    )}
                                                </div>
                                                <div style={{ fontSize: '12px', color: isWaAvailable ? '#475569' : '#94a3b8', marginTop: '3px' }}>
                                                    {isWaAvailable
                                                        ? <>Instant WhatsApp message to <strong style={{ color: '#1e293b' }}>{maskPhone(userMobile)}</strong></>
                                                        : 'WhatsApp OTP channel is currently disabled in Admin Settings'}
                                                </div>
                                            </div>
                                            <div style={{ fontSize: '19px', color: isSel ? '#16a34a' : '#cbd5e1', flexShrink: 0 }}>
                                                <i className={`bi ${isSel ? 'bi-check-circle-fill' : 'bi-circle'}`}></i>
                                            </div>
                                        </button>
                                    );
                                })()}
                            </div>

                            {/* Action Buttons */}
                            <div style={{ display: 'flex', gap: '10px' }}>
                                <button
                                    type="button"
                                    className="btn btn-light"
                                    onClick={() => setStep('LOGIN')}
                                    disabled={loading}
                                    style={{ height: '44px', flex: 1, borderRadius: '8px', fontSize: '14px' }}
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSendOtp}
                                    className="btn btn-primary"
                                    disabled={loading || !selectedChannel}
                                    style={{
                                        height: '44px',
                                        flex: 2,
                                        borderRadius: '8px',
                                        fontSize: '14px',
                                        fontWeight: 600,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px'
                                    }}
                                >
                                    {loading ? (
                                        <>
                                            <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                                            <span>Sending...</span>
                                        </>
                                    ) : (
                                        <>
                                            <span>Send OTP</span>
                                            <i className="bi bi-send-fill" style={{ fontSize: '13px' }}></i>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    )}

                    {/* ========================================================== */}
                    {/* STEP 3: VERIFY YOUR IDENTITY (IMPROVED 6-DIGIT PIN UI)     */}
                    {/* ========================================================== */}
                    {step === 'OTP' && (
                        <div>
                            {/* Header */}
                            <div style={{ marginBottom: '20px' }}>
                                <button
                                    type="button"
                                    onClick={() => setStep('CHOOSE_CHANNEL')}
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                        padding: 0,
                                        fontSize: '12.5px',
                                        color: '#4f46e5',
                                        fontWeight: 600,
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        marginBottom: '10px'
                                    }}
                                >
                                    <i className="bi bi-arrow-left"></i>
                                    <span>Change delivery method</span>
                                </button>
                                <h2 style={{
                                    fontFamily: 'Outfit, sans-serif',
                                    fontSize: '24px', fontWeight: 700,
                                    color: 'var(--text-primary)', marginBottom: '6px'
                                }}>
                                    Verify Your Identity
                                </h2>
                                <p style={{ color: 'var(--text-muted)', fontSize: '13.5px', margin: 0 }}>
                                    We've sent a 6-digit one-time password to:
                                </p>
                            </div>

                            {/* Delivery Target Badge */}
                            <div style={{
                                padding: '12px 16px',
                                borderRadius: '10px',
                                background: '#f8fafc',
                                border: '1px solid #e2e8f0',
                                marginBottom: '24px',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <div style={{
                                        width: '32px', height: '32px',
                                        borderRadius: '6px',
                                        background: '#eff6ff',
                                        color: '#2563eb',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        fontSize: '15px'
                                    }}>
                                        <i className={selectedChannel === 'sms' ? 'bi bi-chat-dots-fill' : selectedChannel === 'email' ? 'bi bi-envelope-fill' : 'bi bi-whatsapp'}></i>
                                    </div>
                                    <div>
                                        <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                                            {selectedChannel === 'sms' ? 'Mobile SMS' : selectedChannel === 'email' ? 'Registered Email' : 'WhatsApp'}
                                        </div>
                                        <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#1e293b' }}>
                                            {selectedChannel === 'sms' ? maskPhone(userMobile) : selectedChannel === 'email' ? maskEmail(userEmail) : maskPhone(userMobile)}
                                        </div>
                                    </div>
                                </div>
                                <span style={{
                                    fontSize: '11.5px',
                                    fontWeight: 600,
                                    color: timeLeft < 120 ? '#dc2626' : '#475569',
                                    background: timeLeft < 120 ? '#fef2f2' : '#ffffff',
                                    border: `1px solid ${timeLeft < 120 ? '#fecaca' : '#e2e8f0'}`,
                                    padding: '3px 8px',
                                    borderRadius: '6px'
                                }}>
                                    <i className="bi bi-clock me-1"></i>
                                    {formatTime(timeLeft)}
                                </span>
                            </div>

                            {/* 6 Segmented OTP Boxes */}
                            <form onSubmit={handleVerifyOtp}>
                                <div style={{ marginBottom: '22px' }}>
                                    <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '10px', textAlign: 'center' }}>
                                        Enter 6-Digit Verification Code
                                    </label>
                                    <div
                                        onPaste={handlePaste}
                                        style={{
                                            display: 'flex',
                                            justifyContent: 'center',
                                            gap: '8px'
                                        }}
                                    >
                                        {otpDigits.map((digit, idx) => (
                                            <input
                                                key={idx}
                                                ref={el => otpInputRefs.current[idx] = el}
                                                type="text"
                                                inputMode="numeric"
                                                maxLength={1}
                                                value={digit}
                                                onChange={e => handleDigitChange(idx, e.target.value)}
                                                onKeyDown={e => handleKeyDown(idx, e)}
                                                style={{
                                                    width: '46px',
                                                    height: '52px',
                                                    borderRadius: '10px',
                                                    border: digit ? '2px solid #4f46e5' : '1.5px solid #cbd5e1',
                                                    background: digit ? '#f5f3ff' : '#ffffff',
                                                    textAlign: 'center',
                                                    fontSize: '22px',
                                                    fontWeight: 700,
                                                    color: '#1e1b4b',
                                                    outline: 'none',
                                                    boxShadow: digit ? '0 0 0 3px rgba(99, 102, 241, 0.15)' : 'none',
                                                    transition: 'all 0.15s ease'
                                                }}
                                            />
                                        ))}
                                    </div>
                                </div>

                                {/* Resend Section */}
                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                    marginBottom: '24px',
                                    fontSize: '13px'
                                }}>
                                    <span style={{ color: 'var(--text-muted)' }}>
                                        Didn't receive code?
                                    </span>
                                    {resendCooldown > 0 ? (
                                        <span style={{ color: '#64748b', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '4px' }}>
                                            <i className="bi bi-arrow-repeat" style={{ animation: 'spin 4s linear infinite' }}></i>
                                            Resend in {resendCooldown}s
                                        </span>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={handleResendOtp}
                                            disabled={loading}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                color: '#4f46e5',
                                                fontWeight: 700,
                                                cursor: 'pointer',
                                                padding: 0,
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '4px'
                                            }}
                                        >
                                            <i className="bi bi-arrow-clockwise"></i>
                                            Resend OTP
                                        </button>
                                    )}
                                </div>

                                {/* Action Buttons */}
                                <div style={{ display: 'flex', gap: '10px' }}>
                                    <button
                                        type="button"
                                        className="btn btn-light"
                                        onClick={() => setStep('CHOOSE_CHANNEL')}
                                        disabled={loading}
                                        style={{ height: '46px', flex: 1, borderRadius: '8px', fontSize: '14px', fontWeight: 500 }}
                                    >
                                        Back
                                    </button>
                                    <button
                                        type="submit"
                                        className="btn btn-primary"
                                        disabled={loading || otpDigits.join('').length !== 6}
                                        style={{
                                            height: '46px',
                                            flex: 2,
                                            borderRadius: '8px',
                                            fontSize: '14.5px',
                                            fontWeight: 600,
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: '6px',
                                            background: otpDigits.join('').length === 6 ? 'linear-gradient(135deg, #4f46e5, #4338ca)' : undefined,
                                            boxShadow: otpDigits.join('').length === 6 ? '0 4px 14px rgba(79, 70, 229, 0.35)' : 'none'
                                        }}
                                    >
                                        {loading ? (
                                            <>
                                                <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />
                                                <span>Verifying...</span>
                                            </>
                                        ) : (
                                            <>
                                                <span>Verify & Login</span>
                                                <i className="bi bi-check-circle-fill"></i>
                                            </>
                                        )}
                                    </button>
                                </div>
                            </form>
                        </div>
                    )}

                    {/* Footer */}
                    <div style={{ marginTop: '28px', textAlign: 'center' }}>
                        <div style={{
                            display: 'inline-flex', alignItems: 'center', gap: '6px',
                            fontSize: '12px', color: 'var(--text-muted)',
                            background: 'var(--gray-100)',
                            border: '1px solid var(--app-border)',
                            borderRadius: '6px',
                            padding: '6px 12px'
                        }}>
                            <i className="bi bi-shield-check" style={{ color: 'var(--success)' }} />
                            256-bit End-to-End Encrypted Security
                        </div>
                        <div className="mt-3" style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                            Developed by <a href="https://hackvitrasec.com/" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--primary-600)', textDecoration: 'none', fontWeight: '500' }}>HackVitraSec Solutions</a>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default Login;
