import React, { createContext, useState, useEffect } from 'react';
import api from '../utils/api';
import { toast } from 'react-toastify';

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [systemStatus, setSystemStatus] = useState({
        maintenance_mode: false,
        source: 'db',
        roles: ['FACULTY', 'DEPARTMENT_ADMIN'],
        title: 'Portal & Timetable Under Scheduled Work',
        message: '',
        eta: '30 Minutes'
    });

    const refreshSystemStatus = async () => {
        try {
            const res = await api.get('/system-status');
            if (res.data?.success) {
                setSystemStatus(res.data);
                return res.data;
            }
        } catch {
            // Keep existing status if unreachable
        }
        return null;
    };

    useEffect(() => {
        const checkAuth = async () => {
            try {
                const [meRes] = await Promise.all([
                    api.get('/auth/me'),
                    refreshSystemStatus()
                ]);
                if (meRes.data.success) {
                    const u = meRes.data.user;
                    setUser(u);
                    sessionStorage.setItem('tt_session_active', 'true');
                    localStorage.setItem('tt_last_active_time', Date.now().toString());
                    localStorage.setItem('tt_last_role', u.role);
                }
            } catch (error) {
                // Not authenticated
                setUser(null);
                localStorage.removeItem('tt_last_active_time');
                localStorage.removeItem('tt_last_role');
                sessionStorage.removeItem('tt_session_active');
            } finally {
                setLoading(false);
            }
        };
        
        checkAuth();
    }, []);

    // Keep last active timestamp updated while user is logged in
    useEffect(() => {
        if (!user) return;

        const updateTimestamp = () => {
            localStorage.setItem('tt_last_active_time', Date.now().toString());
            localStorage.setItem('tt_last_role', user.role);
            sessionStorage.setItem('tt_session_active', 'true');
        };

        updateTimestamp();

        // Update every 15 seconds while app is open
        const interval = setInterval(updateTimestamp, 15000);

        // Also update when user interacts or before closing tab
        const handleActivity = () => updateTimestamp();
        window.addEventListener('click', handleActivity);
        window.addEventListener('keydown', handleActivity);
        window.addEventListener('beforeunload', handleActivity);

        return () => {
            clearInterval(interval);
            window.removeEventListener('click', handleActivity);
            window.removeEventListener('keydown', handleActivity);
            window.removeEventListener('beforeunload', handleActivity);
        };
    }, [user]);

    const login = async (username, password) => {
        try {
            const res = await api.post('/auth/login', { username, password });
            if (res.data.success) {
                if (res.data.requiresOtp) {
                    return { 
                        requiresOtp: true, 
                        role: res.data.role || '',
                        username: res.data.username, 
                        email: res.data.email, 
                        mobile: res.data.mobile, 
                        availableChannels: res.data.availableChannels || [],
                        channelStatus: res.data.channelStatus || {}
                    };
                }
                const u = res.data.user;
                setUser(u);
                sessionStorage.setItem('tt_session_active', 'true');
                localStorage.setItem('tt_last_active_time', Date.now().toString());
                localStorage.setItem('tt_last_role', u.role);
                toast.success('Logged in successfully!');
                return { success: true };
            }
        } catch (error) {
            if (!error.isDbTimeout) {
                const msg = error.response?.data?.message || 'Login failed';
                toast.error(msg);
            }
            return { success: false };
        }
    };

    const sendOtp = async (identifier, channel = 'sms') => {
        try {
            let payload = {};
            if (typeof identifier === 'object') {
                payload = identifier;
            } else if (/^\+?[0-9]{10,12}$/.test(String(identifier).trim())) {
                payload = { phone: String(identifier).trim(), channel };
            } else {
                payload = { username: String(identifier).trim(), channel };
            }

            const res = await api.post('/auth/send-otp', payload);
            if (res.data.success) {
                toast.success(res.data.message || 'OTP sent successfully!');
                return { success: true, message: res.data.message, data: res.data };
            }
            return { success: false, message: res.data.message || 'Failed to send OTP' };
        } catch (error) {
            const msg = error.response?.data?.message || 'Failed to send OTP';
            toast.error(msg);
            return { success: false, message: msg };
        }
    };

    const verifyOtp = async (identifier, otp) => {
        try {
            let payload = {};
            if (typeof identifier === 'object') {
                payload = { ...identifier, otp };
            } else if (/^\+?[0-9]{10,12}$/.test(String(identifier).trim())) {
                payload = { phone: String(identifier).trim(), otp };
            } else {
                payload = { username: String(identifier).trim(), otp };
            }

            const res = await api.post('/auth/verify-otp', payload);
            if (res.data.success) {
                const u = res.data.user;
                setUser(u);
                sessionStorage.setItem('tt_session_active', 'true');
                localStorage.setItem('tt_last_active_time', Date.now().toString());
                localStorage.setItem('tt_last_role', u.role);
                toast.success('OTP verified. Logged in successfully!');
                return { success: true, user: u };
            }
            return { success: false, message: res.data.message };
        } catch (error) {
            const msg = error.response?.data?.message || 'OTP Verification failed';
            toast.error(msg);
            return { success: false, message: msg };
        }
    };

    const resendOtp = async (identifier) => {
        return await sendOtp(identifier);
    };

    const logout = async () => {
        try {
            localStorage.removeItem('tt_last_active_time');
            localStorage.removeItem('tt_last_role');
            sessionStorage.removeItem('tt_session_active');
            await api.post('/auth/logout');
            setUser(null);
            toast.info('Logged out successfully');
        } catch (error) {
            console.error('Logout error', error);
        }
    };

    return (
        <AuthContext.Provider value={{ user, loading, systemStatus, refreshSystemStatus, login, sendOtp, verifyOtp, resendOtp, logout }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => React.useContext(AuthContext);

