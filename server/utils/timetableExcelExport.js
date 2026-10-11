import db from '../config/db.js';
import * as xlsx from 'xlsx';
import path from 'path';
import fs from 'fs';

export const generateAndSaveTimetableExcel = async (session_id, dept_id = null) => {
    try {
        let query = `
            SELECT 
                c.program_name as 'Program', 
                c.semester as 'Semester', 
                sec.section_name as 'Section', 
                sub.full_name as 'Subject', 
                sub.short_code as 'Subject Code',
                teach.full_name as 'Teacher', 
                teach.short_name as 'Teacher Short',
                r.name as 'Room', 
                day_join.name as 'Day', 
                day_join.day_order,
                s.start_time as 'Start Time', 
                s.end_time as 'End Time', 
                s.slot_order, 
                s.slot_type
            FROM timetable t
            JOIN subjects sub ON t.subject_id = sub.id
            LEFT JOIN teachers teach ON t.teacher_id = teach.id
            LEFT JOIN rooms r ON t.room_id = r.id
            JOIN sections sec ON t.section_id = sec.id
            JOIN classes c ON sec.class_id = c.id
            JOIN days day_join ON t.day_id = day_join.id
            JOIN time_slots s ON t.time_slot_id = s.id
            WHERE t.session_id = ? AND t.status = 'active'
        `;
        
        const params = [session_id];
        
        if (dept_id) {
            query += ' AND c.department_id = ?';
            params.push(dept_id);
        }
        
        query += ' ORDER BY day_join.day_order ASC, s.slot_order ASC, c.program_name ASC, c.semester ASC, sec.section_name ASC';
        
        const [rows] = await db.query(query, params);
        
        // Remove ordering columns before excel generation
        const cleanedRows = rows.map(r => {
            const { day_order, slot_order, slot_type, ...rest } = r;
            return rest;
        });

        const wb = xlsx.utils.book_new();
        const ws = xlsx.utils.json_to_sheet(cleanedRows);
        xlsx.utils.book_append_sheet(wb, ws, 'Timetable');
        
        const dir = path.join('public', 'uploads', 'history', 'timetables');
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        
        const date = new Date();
        const pad = (n) => n.toString().padStart(2, '0');
        const day = pad(date.getDate());
        const months = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
        const month = months[date.getMonth()];
        const year = date.getFullYear().toString().substring(2);
        
        let hours = date.getHours();
        const ampm = hours >= 12 ? 'Pm' : 'Am';
        hours = hours % 12;
        hours = hours ? hours : 12;
        const hour = pad(hours);
        const min = pad(date.getMinutes());
        
        const dateStr = `${day}_${month}_${year}_${hour}-${min}_${ampm}`;
        
        const deptStr = dept_id ? `dept-${dept_id}` : 'all';
        const fileName = `timetable_${deptStr}_${dateStr}.xlsx`;
        const filePath = path.join(dir, fileName);
        
        xlsx.writeFile(wb, filePath);
        console.log('Timetable excel generated at', filePath);
    } catch (err) {
        console.error('Failed to generate timetable excel', err);
    }
};
