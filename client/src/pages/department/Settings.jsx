import React from 'react';
import PageHeader from '../../components/common/PageHeader';
import MaintenanceAndAiPanel from '../../components/settings/MaintenanceAndAiPanel';
import { useAuth } from '../../context/AuthContext';

const DepartmentSettings = () => {
    const { user } = useAuth();

    return (
        <div className="page-content">
            <PageHeader
                title="Department Maintenance & AI Optimization"
                subtitle="Duplicate cleanup and live AI analysis & trend tracking scoped to your department"
                icon="bi-tools"
            />

            <div className="alert alert-info d-flex align-items-center gap-2 border-0 shadow-sm mb-4" style={{ backgroundColor: 'rgba(99, 102, 241, 0.08)', color: '#4338ca' }}>
                <i className="bi bi-shield-check fs-5"></i>
                <div className="small">
                    <strong>Department Scoped Access:</strong> Duplicate cleanup and AI optimization trends automatically analyze only{' '}
                    <strong>{user?.department_name || 'your assigned department'}</strong> to keep other departments safe.
                </div>
            </div>

            <MaintenanceAndAiPanel selectedDepartment={user?.department_id || ''} />
        </div>
    );
};

export default DepartmentSettings;
