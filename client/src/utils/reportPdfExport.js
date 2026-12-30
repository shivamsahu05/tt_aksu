import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';

const A3_LANDSCAPE_RENDER_WIDTH_PX = 1720;
const A3_PORTRAIT_RENDER_WIDTH_PX = 1320;
const PDF_MARGIN_MM = 6;

/**
 * Builds a crisp pure-HTML rotated vertical label so html2canvas renders DAY and LUNCH
 * headers reliably across every page without CSS writing-mode or SVG text quirks.
 */
const buildVerticalHtmlLabel = (text, rowSpanCount, color = '#0f172a') => {
    const label = String(text || '').trim().toUpperCase();
    const span = Math.max(1, Number(rowSpanCount) || 1);
    const boxHeight = span === 1 ? 34 : span === 2 ? 64 : Math.min(136, Math.max(74, span * 18));
    const fontSize = span === 1 ? 10 : span === 2 ? 12.5 : Math.min(16, Math.max(12, Math.round(boxHeight / Math.max(label.length * 0.72, 4))));

    const outer = document.createElement('div');
    outer.dataset.verticalLabel = '1';
    outer.style.display = 'flex';
    outer.style.alignItems = 'center';
    outer.style.justifyContent = 'center';
    outer.style.width = '28px';
    outer.style.height = `${boxHeight}px`;
    outer.style.margin = '0 auto';
    outer.style.overflow = 'visible';

    const inner = document.createElement('span');
    inner.textContent = label;
    inner.style.display = 'inline-block';
    inner.style.transform = 'rotate(-90deg)';
    inner.style.transformOrigin = 'center center';
    inner.style.whiteSpace = 'nowrap';
    inner.style.fontWeight = '800';
    inner.style.fontSize = `${fontSize}px`;
    inner.style.letterSpacing = '1px';
    inner.style.color = color;
    inner.style.lineHeight = '1';
    outer.appendChild(inner);
    return outer;
};

/**
 * Replaces CSS writing-mode vertical divs inside cloned cells with pure-HTML rotated labels.
 */
const replaceVerticalLabels = (rootEl) => {
    const cells = rootEl.querySelectorAll('td');
    cells.forEach((td) => {
        const verticalDiv = Array.from(td.children).find(
            (el) => el.style && (el.style.writingMode || el.style.position === 'sticky')
        );
        if (!verticalDiv) return;
        const label = (verticalDiv.textContent || '').trim();
        if (!label) return;
        const color = label.toUpperCase() === 'LUNCH' ? '#475569' : '#0f172a';
        const labelEl = buildVerticalHtmlLabel(label, td.rowSpan || 1, color);
        td.innerHTML = '';
        td.appendChild(labelEl);
        td.style.verticalAlign = 'middle';
        td.style.textAlign = 'center';
        td.style.padding = '3px 2px';
        td.style.width = '40px';
        td.style.backgroundColor = '#f8fafc';
    });
};

/**
 * Converts 2-column CSS sub-grids (gridTemplateColumns: '1fr 1fr') into flexbox rows
 * because html2canvas 1.4.x has incomplete CSS Grid and grid-column: 1 / -1 support.
 */
const convertSubGridsToFlex = (rootEl) => {
    const divs = rootEl.querySelectorAll('div');
    divs.forEach((div) => {
        if (div.style.display !== 'grid' || !String(div.style.gridTemplateColumns || '').includes('1fr 1fr')) {
            return;
        }
        const children = Array.from(div.children);
        const wrapper = document.createElement('div');
        wrapper.style.display = 'flex';
        wrapper.style.flexDirection = 'column';
        wrapper.style.width = '100%';
        wrapper.style.height = '100%';

        const hasExplicitRows = children.some((c) => c.dataset?.gridRow || c.style?.gridRow);
        if (hasExplicitRows) {
            const rowBuckets = new Map();
            children.forEach((child) => {
                const rKey = String(child.dataset?.gridRow || child.style?.gridRow || '1').trim();
                if (!rowBuckets.has(rKey)) rowBuckets.set(rKey, []);
                rowBuckets.get(rKey).push(child);
            });
            const sortedRowKeys = Array.from(rowBuckets.keys()).sort((a, b) => Number(a) - Number(b));
            sortedRowKeys.forEach((rKey, rIdx) => {
                const rowItems = rowBuckets.get(rKey);
                const fullWidthItems = rowItems.filter((c) => String(c.style.gridColumn || '').replace(/\s+/g, '') === '1/-1');
                if (fullWidthItems.length === rowItems.length) {
                    fullWidthItems.forEach((child) => {
                        child.style.gridColumn = '';
                        child.style.gridRow = '';
                        child.style.width = '100%';
                        if (rIdx > 0) child.style.borderTop = '1px solid #cbd5e1';
                        wrapper.appendChild(child);
                    });
                    return;
                }
                const row = document.createElement('div');
                row.style.display = 'flex';
                row.style.width = '100%';
                row.style.alignItems = 'stretch';
                if (rIdx > 0) row.style.borderTop = '1px solid #cbd5e1';

                const left = document.createElement('div');
                left.style.flex = '1 1 50%';
                left.style.width = '50%';
                left.style.display = 'flex';
                left.style.flexDirection = 'column';
                left.style.borderRight = '1px solid #94a3b8';

                const right = document.createElement('div');
                right.style.flex = '1 1 50%';
                right.style.width = '50%';
                right.style.display = 'flex';
                right.style.flexDirection = 'column';

                rowItems.forEach((c) => {
                    const gCol = String(c.style.gridColumn || '').replace(/\s+/g, '');
                    c.style.gridColumn = '';
                    c.style.gridRow = '';
                    if (gCol === '2') right.appendChild(c);
                    else left.appendChild(c);
                });

                row.appendChild(left);
                row.appendChild(right);
                wrapper.appendChild(row);
            });
            div.replaceWith(wrapper);
            return;
        }

        let col1Cards = [];
        let col2Cards = [];

        const flushPairRow = () => {
            if (col1Cards.length === 0 && col2Cards.length === 0) return;
            const row = document.createElement('div');
            row.style.display = 'flex';
            row.style.width = '100%';
            row.style.alignItems = 'stretch';

            const left = document.createElement('div');
            left.style.flex = '1 1 50%';
            left.style.width = '50%';
            left.style.display = 'flex';
            left.style.flexDirection = 'column';
            left.style.borderRight = '1px solid #94a3b8';
            col1Cards.forEach((c) => {
                c.style.gridColumn = '';
                left.appendChild(c);
            });

            const right = document.createElement('div');
            right.style.flex = '1 1 50%';
            right.style.width = '50%';
            right.style.display = 'flex';
            right.style.flexDirection = 'column';
            col2Cards.forEach((c) => {
                c.style.gridColumn = '';
                right.appendChild(c);
            });

            row.appendChild(left);
            row.appendChild(right);
            wrapper.appendChild(row);
            col1Cards = [];
            col2Cards = [];
        };

        children.forEach((child) => {
            const gCol = String(child.style.gridColumn || '').replace(/\s+/g, '');
            if (gCol === '1/-1') {
                flushPairRow();
                child.style.gridColumn = '';
                child.style.width = '100%';
                wrapper.appendChild(child);
            } else if (gCol === '2') {
                col2Cards.push(child);
            } else {
                col1Cards.push(child);
            }
        });
        flushPairRow();

        div.replaceWith(wrapper);
    });
};

const prepareCloneForPdf = (node) => {
    replaceVerticalLabels(node);
    convertSubGridsToFlex(node);
    return node;
};

const waitForImages = async (container) => {
    const imgs = Array.from(container.querySelectorAll('img'));
    await Promise.all(
        imgs.map((img) => {
            if (img.complete && img.naturalWidth > 0) return Promise.resolve();
            return new Promise((resolve) => {
                img.addEventListener('load', resolve, { once: true });
                img.addEventListener('error', resolve, { once: true });
            });
        })
    );
};

/**
 * Extracts logical blocks from a report <tbody> so pagination never breaks
 * mid-row and split Day blocks preserve clean DAY + LUNCH rowSpans.
 */
const extractLogicalBlocks = (tbody) => {
    const rows = Array.from(tbody.querySelectorAll(':scope > tr'));
    const blocks = [];
    let i = 0;

    while (i < rows.length) {
        const firstRow = rows[i];
        const rowSpanTemplates = [];
        let visualCol = 0;
        let maxSpan = 1;

        Array.from(firstRow.cells).forEach((td) => {
            const rSpan = td.rowSpan || 1;
            const cSpan = td.colSpan || 1;
            if (rSpan > 1) {
                maxSpan = Math.max(maxSpan, rSpan);
                rowSpanTemplates.push({
                    visualCol,
                    template: td.cloneNode(true),
                });
            }
            visualCol += cSpan;
        });

        if (maxSpan > 1) {
            const blockRows = rows.slice(i, i + maxSpan);
            blocks.push({ isDayBlock: true, rows: blockRows, rowSpanTemplates });
            i += maxSpan;
        } else {
            blocks.push({ isDayBlock: false, rows: [firstRow], rowSpanTemplates: [] });
            i += 1;
        }
    }
    return blocks;
};

/**
 * Builds cloned <tr> nodes for a contiguous sub-slice [startIdx..endIdx) of a DayBlock,
 * re-attaching DAY and LUNCH rowSpan cells at exact visual columns to the slice's first row.
 */
const buildSliceRows = (block, startIdx, endIdx) => {
    const slice = block.rows.slice(startIdx, endIdx).map((tr) => tr.cloneNode(true));
    if (slice.length === 0) return slice;

    if (block.isDayBlock && block.rowSpanTemplates.length > 0) {
        const topRow = slice[0];
        if (startIdx === 0) {
            let vCol = 0;
            const templateCols = new Set(block.rowSpanTemplates.map((t) => t.visualCol));
            Array.from(topRow.cells).forEach((td) => {
                if (templateCols.has(vCol)) {
                    td.rowSpan = slice.length;
                }
                vCol += td.colSpan || 1;
            });
        } else {
            const sortedTemplates = [...block.rowSpanTemplates].sort((a, b) => a.visualCol - b.visualCol);
            sortedTemplates.forEach(({ visualCol, template }) => {
                const cell = template.cloneNode(true);
                cell.rowSpan = slice.length;
                let currCol = 0;
                let refNode = null;
                for (const existing of Array.from(topRow.cells)) {
                    if (currCol >= visualCol) {
                        refNode = existing;
                        break;
                    }
                    currCol += existing.colSpan || 1;
                }
                topRow.insertBefore(cell, refNode);
            });
            topRow.classList.add('day-divider-row');
        }
    }
    slice.forEach((tr) => prepareCloneForPdf(tr));
    return slice;
};

const buildPageScaffold = (headerTemplate, theadTemplate, tableClassName, tableStyleText) => {
    const pageDiv = document.createElement('div');
    pageDiv.className = 'pdf-page-chunk';

    if (headerTemplate) {
        const hdr = headerTemplate.cloneNode(true);
        hdr.classList.remove('d-none', 'd-print-flex');
        hdr.classList.add('d-flex');
        hdr.style.marginBottom = '6px';
        const logo = hdr.querySelector('img');
        if (logo) {
            logo.style.width = '56px';
            logo.style.height = '56px';
        }
        const h3 = hdr.querySelector('h3');
        if (h3) h3.style.fontSize = '16pt';
        const h5 = hdr.querySelector('h5');
        if (h5) h5.style.fontSize = '12pt';
        pageDiv.appendChild(hdr);
    }

    const table = document.createElement('table');
    table.className = tableClassName;
    table.classList.remove('table');
    if (tableStyleText) table.style.cssText = tableStyleText;
    table.style.width = '100%';
    table.style.minWidth = '100%';

    if (theadTemplate) {
        table.appendChild(theadTemplate.cloneNode(true));
    }
    const tbody = document.createElement('tbody');
    table.appendChild(tbody);
    pageDiv.appendChild(table);

    return { pageDiv, table, tbody };
};

const buildScopedPdfStyles = () => `
    .pdf-capture-stage {
        background: #ffffff;
        color: #0f172a;
        font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    }
    .pdf-capture-stage .pdf-page-chunk {
        background: #ffffff;
        padding: 4px 6px 8px 6px;
        width: 100%;
    }
    .pdf-capture-stage .report-table {
        width: 100% !important;
        min-width: 100% !important;
        border-collapse: collapse !important;
        border: 1.5px solid #334155 !important;
        margin-bottom: 6px !important;
        font-size: 11px !important;
    }
    .pdf-capture-stage .report-table th,
    .pdf-capture-stage .report-table td {
        padding: 2px 2px !important;
        border: 1px solid #64748b !important;
        vertical-align: middle !important;
        box-shadow: none !important;
    }
    .pdf-capture-stage .report-table td {
        color: #0f172a !important;
        --bs-table-bg: #ffffff;
        --bs-table-color: #0f172a;
    }
    .pdf-capture-stage .report-table th.bg-light,
    .pdf-capture-stage .report-table td.bg-light,
    .pdf-capture-stage .bg-light {
        background-color: #f8fafc !important;
        color: #0f172a !important;
    }
    .pdf-capture-stage .report-table thead th {
        border-top: 1.5px solid #334155 !important;
        border-bottom: 2px solid #0f172a !important;
        background-color: #f8fafc !important;
        color: #0f172a !important;
        box-shadow: none !important;
    }
    .pdf-capture-stage .report-table tbody tr.class-divider-row > td {
        border-bottom: 1.5px solid #334155 !important;
    }
    .pdf-capture-stage .report-table tbody tr.day-divider-row > td,
    .pdf-capture-stage .report-table tbody tr.day-divider-row > th {
        border-top: 2.5px solid #0f172a !important;
        box-shadow: none !important;
    }
    .pdf-capture-stage .report-table td > div:not(.empty-day-line):not([data-vertical-label="1"]) {
        min-height: 28px !important;
        padding-top: 2px !important;
        padding-bottom: 2px !important;
    }
    .pdf-capture-stage .report-table .slot-subject-text {
        font-size: 11.5px !important;
        line-height: 1.18 !important;
        white-space: nowrap !important;
        overflow: visible !important;
        text-overflow: clip !important;
    }
    .pdf-capture-stage .report-table .slot-meta-text {
        font-size: 10.5px !important;
        line-height: 1.15 !important;
        white-space: nowrap !important;
        overflow: visible !important;
        text-overflow: clip !important;
    }
    .pdf-capture-stage .report-table .slot-subject-text.lab-slot-text {
        font-size: 13px !important;
        font-weight: 800 !important;
    }
    .pdf-capture-stage .report-table .slot-meta-text.lab-slot-meta {
        font-size: 11.2px !important;
        font-weight: 700 !important;
    }
    .pdf-capture-stage .report-table td.empty-day-cell {
        background-color: #f1f5f9 !important;
        vertical-align: middle !important;
    }
    .pdf-capture-stage .report-table td.empty-day-cell .empty-day-line {
        width: 80% !important;
        height: 0 !important;
        min-height: 0 !important;
        padding: 0 !important;
        margin: 0 auto !important;
        border-top: 1.8px solid #64748b !important;
    }
`;

/**
 * Exports all rendered report groups in `printEl` onto A3 PDF pages matching
 * the Print layout, colors, logos, headers, multi-line periods, and row dividers.
 */
export const exportTimetableReportPDF = async ({
    printEl,
    orientation = 'landscape',
    fileName = 'Timetable_Report.pdf',
    onProgress,
}) => {
    if (!printEl) throw new Error('Print container is not mounted');

    const groupContainers = Array.from(printEl.children).filter(
        (el) => el.tagName === 'DIV' && el.querySelector('.report-table')
    );
    if (groupContainers.length === 0) {
        throw new Error('No report tables found to export');
    }

    const doc = new jsPDF({ orientation, unit: 'mm', format: 'a3', compress: true });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const availW = pageW - 2 * PDF_MARGIN_MM;
    const availH = pageH - 2 * PDF_MARGIN_MM;

    const renderWidthPx = orientation === 'portrait' ? A3_PORTRAIT_RENDER_WIDTH_PX : A3_LANDSCAPE_RENDER_WIDTH_PX;
    const maxPageHeightPx = Math.floor(renderWidthPx * (availH / availW));

    const stage = document.createElement('div');
    stage.className = 'pdf-capture-stage';
    stage.style.position = 'fixed';
    stage.style.left = '-25000px';
    stage.style.top = '0';
    stage.style.width = `${renderWidthPx}px`;
    stage.style.zIndex = '-1';

    const styleTag = document.createElement('style');
    styleTag.textContent = buildScopedPdfStyles();
    stage.appendChild(styleTag);

    const mountBox = document.createElement('div');
    mountBox.style.width = '100%';
    stage.appendChild(mountBox);
    document.body.appendChild(stage);

    let isFirstPdfPage = true;
    let pageCounter = 0;

    const captureAndAppendPage = async (pageEl) => {
        await waitForImages(pageEl);
        const canvas = await html2canvas(pageEl, {
            scale: 2,
            useCORS: true,
            backgroundColor: '#ffffff',
            logging: false,
            windowWidth: renderWidthPx,
        });
        if (!isFirstPdfPage) {
            doc.addPage('a3', orientation);
        }
        isFirstPdfPage = false;
        pageCounter += 1;
        if (onProgress) onProgress(pageCounter);

        const imgData = canvas.toDataURL('image/png');
        const ratio = Math.min(availW / canvas.width, availH / canvas.height);
        const drawW = canvas.width * ratio;
        const drawH = canvas.height * ratio;
        const x = PDF_MARGIN_MM + (availW - drawW) / 2;
        doc.addImage(imgData, 'PNG', x, PDF_MARGIN_MM, drawW, drawH, undefined, 'FAST');
    };

    try {
        for (const groupEl of groupContainers) {
            const headerTemplate = groupEl.querySelector('.d-print-flex');
            const scrollContainer = groupEl.querySelector('.report-scroll-container');
            const sourceTable = groupEl.querySelector('.report-table');
            if (!sourceTable) continue;

            const thead = sourceTable.querySelector('thead');
            const tbody = sourceTable.querySelector('tbody');
            if (!tbody) continue;

            // Collect footer boxes (Faculty Legend, NPTEL Note) after </table>
            const footerTemplates = scrollContainer
                ? Array.from(scrollContainer.children).filter((ch) => ch !== sourceTable && !ch.classList.contains('report-table'))
                : [];

            const blocks = extractLogicalBlocks(tbody);
            const tableClass = sourceTable.className;
            const tableStyle = sourceTable.style.cssText;

            let current = buildPageScaffold(headerTemplate, thead, tableClass, tableStyle);
            mountBox.innerHTML = '';
            mountBox.appendChild(current.pageDiv);

            const finalizeCurrentPage = async () => {
                if (current.tbody.children.length === 0) return;
                await captureAndAppendPage(current.pageDiv);
                current = buildPageScaffold(headerTemplate, thead, tableClass, tableStyle);
                mountBox.innerHTML = '';
                mountBox.appendChild(current.pageDiv);
            };

            for (const block of blocks) {
                const wholeSlice = buildSliceRows(block, 0, block.rows.length);
                wholeSlice.forEach((tr) => current.tbody.appendChild(tr));

                if (current.pageDiv.scrollHeight <= maxPageHeightPx) {
                    continue;
                }

                // Adding the whole block overflowed current page: rollback those rows first
                wholeSlice.forEach((tr) => tr.remove());

                // If current page already has previous blocks, flush it and retry on a fresh page
                if (current.tbody.children.length > 0) {
                    await finalizeCurrentPage();
                    wholeSlice.forEach((tr) => current.tbody.appendChild(tr));
                    if (current.pageDiv.scrollHeight <= maxPageHeightPx) {
                        continue;
                    }
                    wholeSlice.forEach((tr) => tr.remove());
                }

                // Single block alone is taller than 1 page: split cleanly across class boundaries
                let cursor = 0;
                while (cursor < block.rows.length) {
                    let endIdx = cursor + 1;
                    let lastGoodSlice = buildSliceRows(block, cursor, endIdx);
                    lastGoodSlice.forEach((tr) => current.tbody.appendChild(tr));

                    while (endIdx < block.rows.length) {
                        const nextEnd = endIdx + 1;
                        const testSlice = buildSliceRows(block, cursor, nextEnd);
                        current.tbody.innerHTML = '';
                        testSlice.forEach((tr) => current.tbody.appendChild(tr));

                        if (current.pageDiv.scrollHeight > maxPageHeightPx) {
                            current.tbody.innerHTML = '';
                            lastGoodSlice.forEach((tr) => current.tbody.appendChild(tr));
                            break;
                        }
                        lastGoodSlice = testSlice;
                        endIdx = nextEnd;
                    }

                    cursor = endIdx;
                    if (cursor < block.rows.length) {
                        await finalizeCurrentPage();
                    }
                }
            }

            // Try appending footers (Faculty Legend & MOOC Note) to the final page of this group
            const clonedFooters = footerTemplates.map((f) => f.cloneNode(true));
            clonedFooters.forEach((f) => current.pageDiv.appendChild(f));

            if (current.pageDiv.scrollHeight <= maxPageHeightPx || current.tbody.children.length === 0) {
                await captureAndAppendPage(current.pageDiv);
            } else {
                // Footer pushed the final page over A3 height: render table page then put footers neatly on next page
                clonedFooters.forEach((f) => f.remove());
                await finalizeCurrentPage();

                const footerPage = buildPageScaffold(headerTemplate, null, tableClass, tableStyle);
                footerPage.table.remove();
                clonedFooters.forEach((f) => footerPage.pageDiv.appendChild(f));
                mountBox.innerHTML = '';
                mountBox.appendChild(footerPage.pageDiv);
                await captureAndAppendPage(footerPage.pageDiv);
            }
        }

        doc.save(fileName);
    } finally {
        stage.remove();
    }
};
