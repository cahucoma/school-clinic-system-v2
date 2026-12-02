import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { strToU8, zipSync } from 'fflate';

const STATUS_LABELS = {
    pending: 'Pending',
    confirmed: 'Approved',
    rejected: 'Rejected',
    completed: 'Completed',
    cancelled: 'Cancelled',
};

function formatPeriod(value) {
    return value[0].toUpperCase() + value.slice(1);
}

export function buildReportSheets(report) {
    const { summary, trends, statusBreakdown, studentVisits, filters, reasonReport } = report;
    return [
        {
            name: 'Summary',
            rows: [
                ['CampusCare appointment report'],
                ['Date range', `${filters.from} to ${filters.to}`],
                ['Trend period', formatPeriod(filters.period)],
                ['Trend status filter', filters.status === 'all' ? 'All statuses' : STATUS_LABELS[filters.status]],
                ['Registered students', summary.registeredStudents],
                ['Total appointments', summary.totalAppointments],
                ['Pending appointments', summary.pendingAppointments],
                ['Approved appointments', summary.approvedAppointments],
                ['Completed appointments', summary.completedAppointments],
                ['Cancelled appointments', summary.cancelledAppointments],
                ['Rejected appointments', summary.rejectedAppointments],
                ['Common visit reasons', reasonReport.message],
            ],
        },
        {
            name: 'Trends',
            rows: [
                ['Period', 'Total', 'Pending', 'Approved', 'Rejected', 'Completed', 'Cancelled'],
                ...trends.map((row) => [
                    row.period,
                    row.total,
                    row.pending,
                    row.confirmed,
                    row.rejected,
                    row.completed,
                    row.cancelled,
                ]),
            ],
        },
        {
            name: 'Status',
            rows: [
                ['Appointment status', 'Count'],
                ...statusBreakdown.map((row) => [STATUS_LABELS[row.status] || row.status, row.count]),
            ],
        },
        {
            name: 'Student Visits',
            rows: [
                ['Statistic', 'Count'],
                ['Completed clinic visits', studentVisits.totalVisits],
                ['Unique students with completed visits', studentVisits.uniqueStudents],
                ['Students with 1 visit', studentVisits.oneVisitStudents],
                ['Students with 2-3 visits', studentVisits.twoToThreeVisitStudents],
                ['Students with 4+ visits', studentVisits.fourPlusVisitStudents],
            ],
        },
    ];
}

function escapeXml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function columnName(index) {
    let value = index + 1;
    let result = '';
    while (value > 0) {
        const remainder = (value - 1) % 26;
        result = String.fromCharCode(65 + remainder) + result;
        value = Math.floor((value - 1) / 26);
    }
    return result;
}

function worksheetXml(rows) {
    const xmlRows = rows.map((row, rowIndex) => {
        const rowNumber = rowIndex + 1;
        const cells = row.map((value, columnIndex) => {
            const reference = `${columnName(columnIndex)}${rowNumber}`;
            if (typeof value === 'number' && Number.isFinite(value)) {
                return `<c r="${reference}"><v>${value}</v></c>`;
            }
            return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value ?? '')}</t></is></c>`;
        }).join('');
        return `<row r="${rowNumber}">${cells}</row>`;
    }).join('');

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${xmlRows}</sheetData></worksheet>`;
}

export function createXlsxBlob(report) {
    const sheets = buildReportSheets(report);
    const files = {
        '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${sheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
</Types>`),
        '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
        'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets>
</workbook>`),
        'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}
</Relationships>`),
    };
    sheets.forEach((sheet, index) => {
        files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(worksheetXml(sheet.rows));
    });
    const archive = zipSync(files, { level: 6 });
    return new Blob([archive], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
}

export function createPdfDocument(report) {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const sheets = buildReportSheets(report);
    doc.setProperties({ title: 'CampusCare Appointment Report', subject: 'Aggregate clinic appointment analytics' });
    doc.setFontSize(18);
    doc.text('CampusCare Appointment Report', 14, 18);
    doc.setFontSize(10);
    doc.text(`Date range: ${report.filters.from} to ${report.filters.to}`, 14, 25);
    doc.text(`Trend: ${formatPeriod(report.filters.period)} · ${report.filters.status === 'all' ? 'All statuses' : STATUS_LABELS[report.filters.status]}`, 14, 31);

    let positionY = 38;
    sheets.forEach((sheet, index) => {
        if (positionY > 245) {
            doc.addPage();
            positionY = 18;
        }
        doc.setFontSize(12);
        doc.text(sheet.name, 14, positionY);
        autoTable(doc, {
            startY: positionY + 3,
            head: [sheet.rows[0]],
            body: sheet.rows.slice(1),
            theme: 'grid',
            styles: { fontSize: 8, cellPadding: 2 },
            headStyles: { fillColor: [30, 64, 175] },
            margin: { left: 14, right: 14 },
        });
        positionY = doc.lastAutoTable.finalY + 10;
        if (index < sheets.length - 1 && positionY > 255) {
            doc.addPage();
            positionY = 18;
        }
    });

    const pageCount = doc.getNumberOfPages();
    for (let page = 1; page <= pageCount; page += 1) {
        doc.setPage(page);
        doc.setFontSize(8);
        doc.setTextColor(100);
        doc.text(`Generated ${new Date().toLocaleString()} · Aggregate data only · Page ${page} of ${pageCount}`, 14, 287);
    }
    return doc;
}
