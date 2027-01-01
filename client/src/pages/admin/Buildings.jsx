import React, { useState, useEffect, useMemo } from 'react';
import api from '../../utils/api';
import { toast } from 'react-toastify';
import { safeDelete, showSuccess } from '../../utils/alerts';
import FormModal from '../../components/common/FormModal';
import PageHeader from '../../components/common/PageHeader';
import DataTable from '../../components/common/DataTable';
import ActionButtons from '../../components/common/ActionButtons';
import InteractiveStatCard from '../../components/common/InteractiveStatCard';
import { useForm } from 'react-hook-form';

const Buildings = () => {
    const [buildings, setBuildings] = useState([]);
    const [allBuildings, setAllBuildings] = useState([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [page, setPage] = useState(1);
    const [totalPages, setTotalPages] = useState(1);
    const [totalRows, setTotalRows] = useState(0);
    const [showModal, setShowModal] = useState(false);
    const [editItem, setEditItem] = useState(null);

    const { register, handleSubmit, reset, formState: { errors, isSubmitting } } = useForm();

    const fetchBuildings = async () => {
        try {
            setLoading(true);
            const res = await api.get('/buildings', {
                params: { page, limit: 10, search: searchTerm }
            });
            if (res.data.success) {
                setBuildings(res.data.data || []);
                setAllBuildings(res.data.all_buildings || res.data.data || []);
                if (res.data.pagination) {
                    setTotalPages(res.data.pagination.totalPages || 1);
                    setTotalRows(res.data.pagination.totalRows || 0);
                } else {
                    setTotalPages(1);
                    setTotalRows((res.data.data || []).length);
                }
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to fetch buildings/blocks');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchBuildings();
    }, [page, searchTerm]);

    const summaryStats = useMemo(() => {
        const list = Array.isArray(allBuildings) ? allBuildings : [];
        const totalBlocks = list.length;
        const blocksWithRooms = list.filter(b => Number(b.room_count) > 0).length;
        const totalRooms = list.reduce((sum, b) => sum + Number(b.room_count || 0), 0);
        const totalDepts = list.reduce((sum, b) => sum + Number(b.department_count || 0), 0);
        return { totalBlocks, blocksWithRooms, totalRooms, totalDepts };
    }, [allBuildings]);

    const handleSearch = (val) => {
        setSearchTerm(val);
        setPage(1);
    };

    const openAddModal = () => {
        setEditItem(null);
        reset({ name: '' });
        setShowModal(true);
    };

    const openEditModal = (bldg) => {
        setEditItem(bldg);
        reset({ name: bldg.name });
        setShowModal(true);
    };

    const onSubmit = async (data) => {
        try {
            const payload = { name: String(data.name || '').trim() };
            if (editItem) {
                await api.put(`/buildings/${editItem.id}`, payload);
                showSuccess('Building / Block updated successfully');
            } else {
                await api.post('/buildings', payload);
                showSuccess('Building / Block added successfully');
            }
            setShowModal(false);
            fetchBuildings();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Operation failed');
        }
    };

    const handleDelete = (id, name) => {
        safeDelete(name, async () => {
            try {
                await api.delete(`/buildings/${id}`);
                showSuccess(`"${name}" deleted successfully`);
                fetchBuildings();
            } catch (error) {
                toast.error(error.response?.data?.message || 'Cannot delete building/block while linked records exist');
            }
        });
    };

    const columns = [
        { label: '#', headerStyle: { width: '56px', paddingLeft: '20px' } },
        { label: 'Building / Block Name' },
        { label: 'Rooms / Labs', className: 'text-center', headerStyle: { width: '140px' } },
        { label: 'Departments', className: 'text-center', headerStyle: { width: '140px' } },
        { label: 'Classes Running', className: 'text-center', headerStyle: { width: '155px' } },
        { label: 'Actions', className: 'text-end', headerStyle: { width: '120px', paddingRight: '20px' } }
    ];

    return (
        <div>
            <PageHeader
                title="Buildings & Blocks"
                subtitle="Manage campus buildings and blocks used across Departments, Classes, Rooms & Smart Allocator"
                icon="bi-buildings-fill"
                actionButton={{ label: 'Add Building / Block', icon: 'bi-plus-lg', onClick: openAddModal }}
            />

            <div className="row g-2 g-md-3 mb-4">
                <div className="col-6 col-lg-3">
                    <InteractiveStatCard
                        icon="bi-buildings-fill"
                        label="Total Blocks"
                        value={summaryStats.totalBlocks}
                        sub="Campus Blocks"
                        gradient="linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%)"
                        shadow="rgba(99, 102, 241, 0.28)"
                        dotColor="#818cf8"
                    />
                </div>
                <div className="col-6 col-lg-3">
                    <InteractiveStatCard
                        icon="bi-door-open-fill"
                        label="Blocks With Rooms"
                        value={summaryStats.blocksWithRooms}
                        sub={`${summaryStats.totalRooms} Rooms Mapped`}
                        gradient="linear-gradient(135deg, #0ea5e9 0%, #38bdf8 100%)"
                        shadow="rgba(14, 165, 233, 0.28)"
                        dotColor="#38bdf8"
                    />
                </div>
                <div className="col-6 col-lg-3">
                    <InteractiveStatCard
                        icon="bi-diagram-3-fill"
                        label="Dept Assignments"
                        value={summaryStats.totalDepts}
                        sub="Primary Dept Blocks"
                        gradient="linear-gradient(135deg, #10b981 0%, #34d399 100%)"
                        shadow="rgba(16, 185, 129, 0.28)"
                        dotColor="var(--success)"
                    />
                </div>
                <div className="col-6 col-lg-3">
                    <InteractiveStatCard
                        icon="bi-info-circle-fill"
                        label="Sync Across Portals"
                        value="Live"
                        valueFontSize="24px"
                        sub="Admin · HOD · Faculty"
                        gradient="linear-gradient(135deg, #f59e0b 0%, #fbbf24 100%)"
                        shadow="rgba(245, 158, 11, 0.28)"
                        dotColor="#f59e0b"
                    />
                </div>
            </div>

            <DataTable
                columns={columns}
                data={buildings}
                loading={loading}
                searchTerm={searchTerm}
                onSearch={handleSearch}
                page={page}
                totalPages={totalPages}
                totalRows={totalRows}
                setPage={setPage}
                searchPlaceholder="Search building or block..."
                emptyMessage="No buildings or blocks added yet."
                emptyIcon="bi-buildings"
                renderRow={(b, idx) => (
                    <tr key={b.id}>
                        <td style={{ color: 'var(--text-muted)', fontSize: '12px', paddingLeft: '20px' }}>
                            {(page - 1) * 10 + idx + 1}
                        </td>
                        <td>
                            <div className="d-flex align-items-center gap-2">
                                <span
                                    className="d-inline-flex align-items-center justify-content-center rounded-2"
                                    style={{ width: '30px', height: '30px', background: 'rgba(99, 102, 241, 0.12)', color: '#6366f1' }}
                                >
                                    <i className="bi bi-building-fill"></i>
                                </span>
                                <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: '14px' }}>{b.name}</span>
                            </div>
                        </td>
                        <td className="text-center">
                            <span className="badge bg-info bg-opacity-10 text-info border border-info border-opacity-25 rounded-pill px-3 py-1">
                                {b.room_count} Rooms
                            </span>
                        </td>
                        <td className="text-center">
                            <span className="badge bg-primary bg-opacity-10 text-primary border border-primary border-opacity-25 rounded-pill px-3 py-1">
                                {b.department_count} Depts
                            </span>
                        </td>
                        <td className="text-center">
                            <span
                                className={`badge rounded-pill px-3 py-1 ${b.class_count > 0 ? 'bg-success bg-opacity-10 text-success border border-success border-opacity-25' : 'bg-secondary bg-opacity-10 text-secondary border'}`}
                                title={`${b.scheduled_class_count || 0} scheduled in active timetable · ${b.home_room_class_count || 0} home-room assigned`}
                            >
                                {b.class_count} Classes
                            </span>
                        </td>
                        <td style={{ paddingRight: '16px' }}>
                            <ActionButtons
                                onEdit={() => openEditModal(b)}
                                onDelete={() => handleDelete(b.id, b.name)}
                            />
                        </td>
                    </tr>
                )}
            />

            <FormModal
                show={showModal}
                title={editItem ? 'Rename Building / Block' : 'Add Building / Block'}
                onClose={() => setShowModal(false)}
                onSubmit={handleSubmit(onSubmit)}
                isSubmitting={isSubmitting}
                submitText={editItem ? 'Update Block' : 'Save Block'}
            >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div>
                        <label className="form-label">
                            Building / Block Name <span style={{ color: 'var(--danger)' }}>*</span>
                        </label>
                        <input
                            type="text"
                            className={`form-control ${errors.name ? 'is-invalid' : ''}`}
                            placeholder="e.g., A Block, Pharmacy Block, Biotech Block"
                            {...register('name', {
                                required: 'Building / Block name is required',
                                maxLength: { value: 100, message: 'Maximum 100 characters allowed' }
                            })}
                            autoFocus
                        />
                        {errors.name && <div className="invalid-feedback">{errors.name.message}</div>}
                        <div className="form-text">
                            {editItem
                                ? 'Renaming updates this block automatically across all linked Departments, Classes, Rooms, and Timetables without losing existing links.'
                                : 'New blocks become immediately available across Departments, Classes, Rooms, Smart Allocator, and portal filters.'}
                        </div>
                    </div>
                </div>
            </FormModal>
        </div>
    );
};

export default Buildings;
