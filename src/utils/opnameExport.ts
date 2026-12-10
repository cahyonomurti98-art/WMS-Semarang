import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  zakToKg,
  type Movement,
  type StockBatch,
} from '../types/wms';
import { formatDateTime, formatNumber, toIsoDateInput } from './fifo';

export interface OpnameExportRow {
  batch: StockBatch;
  hasInput: boolean;
  kgRemainder: number;
  physicalZak: number | null;
  diffZak: number;
  note: string;
}

export interface OpnameExportSummary {
  total: number;
  counted: number;
  matched: number;
  surplusRows: number;
  surplusZak: number;
  shortageRows: number;
  shortageZak: number;
}

export interface ExportStokOpnameParams {
  rows: OpnameExportRow[];
  opnameHistory: Movement[];
  summary: OpnameExportSummary;
  warehouseFilterLabel: string;
  searchQuery?: string;
  operatorName: string;
  globalNote: string;
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

const HEADER_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF334155' } },
  left: { style: 'thin', color: { argb: 'FF334155' } },
  bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
  right: { style: 'thin', color: { argb: 'FF334155' } },
};

const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF475569' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'double', color: { argb: 'FF0F172A' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function applyRangeBorderAndFill(
  ws: ExcelJS.Worksheet,
  rowNum: number,
  startCol: number,
  endCol: number,
  fillArgb: string,
  fontOpts?: Partial<ExcelJS.Font>,
  alignOpts?: Partial<ExcelJS.Alignment>
) {
  const row = ws.getRow(rowNum);
  for (let c = startCol; c <= endCol; c += 1) {
    const cell = row.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
    cell.border = THIN_BORDER;
    if (fontOpts) cell.font = { name: 'Calibri', size: 10, ...fontOpts };
    if (alignOpts) cell.alignment = { vertical: 'middle', ...alignOpts };
  }
}

export async function exportStokOpnameToExcel({
  rows,
  opnameHistory,
  summary,
  warehouseFilterLabel,
  searchQuery,
  operatorName,
  globalNote,
}: ExportStokOpnameParams): Promise<string> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PT.BUKITMEGA MASABDI';
  wb.created = new Date();

  const exportedAt = formatDateTime(Date.now());
  const rawOperator = operatorName.trim();
  const displayKaryawan = rawOperator && rawOperator !== 'Operator Gudang' ? rawOperator : '';

  // =========================================================================
  // SHEET 1: Kertas Kerja & Hasil Stok Opname
  // =========================================================================
  const ws1 = wb.addWorksheet('Kertas Kerja Opname', {
    views: [{ state: 'frozen', ySplit: 8 }],
    pageSetup: {
      orientation: 'portrait',
      paperSize: 9, // A4
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  });

  const colWidths1 = [6, 11, 16, 34, 16, 15, 16, 15, 14, 14, 18, 28];
  ws1.columns = colWidths1.map((w) => ({ width: w }));

  // Row 1: Corporate Navy Title Banner
  ws1.mergeCells('A1:L1');
  const titleRow = ws1.getRow(1);
  titleRow.height = 32;
  const titleCell = titleRow.getCell(1);
  titleCell.value = 'LAPORAN STOK OPNAME';
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

  // Row 2: Subtitle Amber Strip
  ws1.mergeCells('A2:L2');
  const subRow = ws1.getRow(2);
  subRow.height = 20;
  const subCell = subRow.getCell(1);
  subCell.value = `PT.BUKITMEGA MASABDI  ·  Cabang Semarang${
    searchQuery?.trim() ? `  ·  Filter Pencarian: "${searchQuery.trim()}"` : ''
  }`;
  subCell.font = { name: 'Calibri', size: 10, italic: true, color: { argb: 'FF92400E' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  for (let c = 1; c <= 12; c += 1) {
    subRow.getCell(c).border = { bottom: { style: 'thin', color: { argb: 'FFF59E0B' } } };
  }

  // Row 3 & Row 4: Structured Metadata Grid
  ws1.getRow(3).height = 21;
  ws1.mergeCells('A3:B3');
  ws1.getCell('A3').value = 'Tanggal Ekspor';
  applyRangeBorderAndFill(ws1, 3, 1, 2, 'FFF1F5F9', { bold: true, color: { argb: 'FF475569' } }, { horizontal: 'left', indent: 1 });

  ws1.mergeCells('C3:D3');
  ws1.getCell('C3').value = exportedAt;
  applyRangeBorderAndFill(ws1, 3, 3, 4, 'FFFFFFFF', { bold: false, color: { argb: 'FF0F172A' } }, { horizontal: 'left', indent: 1 });

  ws1.getCell('E3').value = 'Filter Zona';
  applyRangeBorderAndFill(ws1, 3, 5, 5, 'FFF1F5F9', { bold: true, color: { argb: 'FF475569' } }, { horizontal: 'left', indent: 1 });

  ws1.mergeCells('F3:H3');
  ws1.getCell('F3').value = warehouseFilterLabel;
  applyRangeBorderAndFill(ws1, 3, 6, 8, 'FFFFFFFF', { bold: false, color: { argb: 'FF0F172A' } }, { horizontal: 'left', indent: 1 });

  ws1.getCell('I3').value = 'Karyawan';
  applyRangeBorderAndFill(ws1, 3, 9, 9, 'FFF1F5F9', { bold: true, color: { argb: 'FF475569' } }, { horizontal: 'left', indent: 1 });

  ws1.mergeCells('J3:L3');
  ws1.getCell('J3').value = displayKaryawan;
  applyRangeBorderAndFill(ws1, 3, 10, 12, 'FFFFFFFF', { bold: true, color: { argb: 'FF0F172A' } }, { horizontal: 'left', indent: 1 });

  ws1.getRow(4).height = 21;
  ws1.mergeCells('A4:B4');
  ws1.getCell('A4').value = 'Status Hitungan';
  applyRangeBorderAndFill(ws1, 4, 1, 2, 'FFF1F5F9', { bold: true, color: { argb: 'FF475569' } }, { horizontal: 'left', indent: 1 });

  ws1.mergeCells('C4:D4');
  ws1.getCell('C4').value = `${formatNumber(summary.counted)} / ${formatNumber(summary.total)} lot dihitung`;
  applyRangeBorderAndFill(ws1, 4, 3, 4, 'FFFFFFFF', { bold: false, color: { argb: 'FF0F172A' } }, { horizontal: 'left', indent: 1 });

  ws1.getCell('E4').value = 'Catatan Umum';
  applyRangeBorderAndFill(ws1, 4, 5, 5, 'FFF1F5F9', { bold: true, color: { argb: 'FF475569' } }, { horizontal: 'left', indent: 1 });

  ws1.mergeCells('F4:L4');
  ws1.getCell('F4').value = globalNote.trim() || '-';
  applyRangeBorderAndFill(ws1, 4, 6, 12, 'FFFFFFFF', { bold: false, color: { argb: 'FF0F172A' } }, { horizontal: 'left', indent: 1 });

  // Row 5: Blank spacer
  ws1.getRow(5).height = 8;

  // Row 6: KPI Summary Bar
  ws1.getRow(6).height = 24;
  ws1.mergeCells('A6:B6');
  ws1.getCell('A6').value = `Total Lot Aktif: ${formatNumber(summary.total)}`;
  applyRangeBorderAndFill(ws1, 6, 1, 2, 'FFF8FAFC', { bold: true, color: { argb: 'FF0F172A' } }, { horizontal: 'center' });

  ws1.mergeCells('C6:D6');
  ws1.getCell('C6').value = `Sudah Dihitung: ${formatNumber(summary.counted)} Lot`;
  applyRangeBorderAndFill(ws1, 6, 3, 4, 'FFF8FAFC', { bold: true, color: { argb: 'FF334155' } }, { horizontal: 'center' });

  ws1.mergeCells('E6:F6');
  ws1.getCell('E6').value = `Sesuai Sistem: ${formatNumber(summary.matched)} Lot`;
  applyRangeBorderAndFill(ws1, 6, 5, 6, 'FFEFF6FF', { bold: true, color: { argb: 'FF1D4ED8' } }, { horizontal: 'center' });

  ws1.mergeCells('G6:I6');
  ws1.getCell('G6').value = `Selisih Lebih (+): +${formatNumber(summary.surplusZak)} zak (+${formatNumber(zakToKg(summary.surplusZak))} kg)`;
  applyRangeBorderAndFill(ws1, 6, 7, 9, 'FFECFDF5', { bold: true, color: { argb: 'FF047857' } }, { horizontal: 'center' });

  ws1.mergeCells('J6:L6');
  ws1.getCell('J6').value = `Selisih Kurang (-): -${formatNumber(summary.shortageZak)} zak (-${formatNumber(zakToKg(summary.shortageZak))} kg)`;
  applyRangeBorderAndFill(ws1, 6, 10, 12, 'FFFFF1F2', { bold: true, color: { argb: 'FFBE123C' } }, { horizontal: 'center' });

  // Row 7: Blank spacer
  ws1.getRow(7).height = 9;

  // Row 8: Table Header
  const headers1 = [
    'No',
    'Lokasi',
    'No. SKU',
    'Nama Barang',
    'Stok Sistem (Zak)',
    'Stok Sistem (Kg)',
    'Stok Fisik (Zak)',
    'Stok Fisik (Kg)',
    'Selisih (Zak)',
    'Selisih (Kg)',
    'Status',
    'Keterangan',
  ];
  const headerRow1 = ws1.getRow(8);
  headerRow1.height = 28;
  headers1.forEach((h, i) => {
    const cell = headerRow1.getCell(i + 1);
    cell.value = h;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    cell.border = HEADER_BORDER;
    cell.alignment = {
      vertical: 'middle',
      horizontal: i === 0 || i === 1 || i === 10 ? 'center' : i >= 4 && i <= 9 ? 'right' : 'left',
      wrapText: true,
    };
  });

  // Data Rows
  let totalSystemZak = 0;
  let totalPhysicalZak = 0;
  let hasAnyPhysical = false;

  const dataStartRow = 9;
  rows.forEach((row, idx) => {
    const b = row.batch;
    const systemZak = b.remainingQty;
    const systemKg = zakToKg(systemZak);
    totalSystemZak += systemZak;

    const validPhysical = row.hasInput && row.kgRemainder === 0 && row.physicalZak !== null;
    if (validPhysical) {
      hasAnyPhysical = true;
      totalPhysicalZak += row.physicalZak!;
    }

    let statusText = 'Belum Dihitung';
    let rowFill = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
    let diffColor = 'FF475569';

    if (row.kgRemainder !== 0) {
      statusText = 'Input Kg Invalid';
      rowFill = 'FFFEF2F2';
      diffColor = 'FFBE123C';
    } else if (validPhysical) {
      if (row.diffZak === 0) {
        statusText = 'Sesuai Sistem';
        diffColor = 'FF1D4ED8';
      } else if (row.diffZak > 0) {
        statusText = 'Selisih Lebih (+)';
        rowFill = 'FFF0FDF4';
        diffColor = 'FF047857';
      } else {
        statusText = 'Selisih Kurang (-)';
        rowFill = 'FFFFF1F2';
        diffColor = 'FFBE123C';
      }
    }

    const rNum = dataStartRow + idx;
    const excelRow = ws1.getRow(rNum);
    excelRow.height = 22;

    const values: (string | number | null)[] = [
      idx + 1,
      b.rackCode,
      b.sku,
      b.productName,
      systemZak,
      systemKg,
      validPhysical ? row.physicalZak! : null,
      validPhysical ? zakToKg(row.physicalZak!) : null,
      validPhysical ? row.diffZak : null,
      validPhysical ? zakToKg(row.diffZak) : null,
      statusText,
      row.note.trim() || '-',
    ];

    values.forEach((val, colIdx) => {
      const c = colIdx + 1;
      const cell = excelRow.getCell(c);
      cell.value = val;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFill } };
      cell.border = THIN_BORDER;

      const isNumeric = c >= 5 && c <= 10;
      const isDiff = c === 9 || c === 10;

      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: c === 2 || c === 3 || (isDiff && validPhysical) || c === 11,
        color: {
          argb:
            isDiff || c === 11
              ? diffColor
              : c === 3
              ? 'FF3730A3'
              : 'FF0F172A',
        },
      };

      if (isNumeric) {
        cell.numFmt = isDiff ? '+#,##0;-#,##0;0' : '#,##0';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else if (c === 1 || c === 2 || c === 11) {
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: c === 4 || c === 12 };
      }
    });

    // Update column width dynamically for long names/notes
    const nameLen = b.productName.length + 3;
    const noteLen = (row.note.trim() || '-').length + 3;
    if (nameLen > (ws1.getColumn(4).width ?? 34)) {
      ws1.getColumn(4).width = Math.min(48, nameLen);
    }
    if (noteLen > (ws1.getColumn(12).width ?? 28)) {
      ws1.getColumn(12).width = Math.min(42, noteLen);
    }
  });

  if (rows.length > 0) {
    ws1.autoFilter = {
      from: { row: 8, column: 1 },
      to: { row: 8 + rows.length, column: 12 },
    };
  }

  // Total Footer Row
  const totalRowNum = dataStartRow + rows.length;
  const totalRow = ws1.getRow(totalRowNum);
  totalRow.height = 25;
  ws1.mergeCells(totalRowNum, 1, totalRowNum, 4);

  const netDiffZak = totalPhysicalZak - totalSystemZak;

  for (let c = 1; c <= 12; c += 1) {
    const cell = totalRow.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    cell.border = TOTAL_BORDER;
    cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: c >= 5 && c <= 10 ? 'right' : 'left' };
  }

  totalRow.getCell(1).value = `TOTAL KESELURUHAN (${formatNumber(rows.length)} Lot Aktif)`;
  totalRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

  const lastDataRow = dataStartRow + Math.max(0, rows.length - 1);
  if (rows.length > 0) {
    totalRow.getCell(5).value = { formula: `SUM(E${dataStartRow}:E${lastDataRow})`, result: totalSystemZak };
    totalRow.getCell(6).value = { formula: `SUM(F${dataStartRow}:F${lastDataRow})`, result: zakToKg(totalSystemZak) };
  } else {
    totalRow.getCell(5).value = 0;
    totalRow.getCell(6).value = 0;
  }
  totalRow.getCell(5).numFmt = '#,##0';
  totalRow.getCell(6).numFmt = '#,##0';

  if (hasAnyPhysical && rows.length > 0) {
    totalRow.getCell(7).value = { formula: `SUM(G${dataStartRow}:G${lastDataRow})`, result: totalPhysicalZak };
    totalRow.getCell(8).value = { formula: `SUM(H${dataStartRow}:H${lastDataRow})`, result: zakToKg(totalPhysicalZak) };
    totalRow.getCell(9).value = { formula: `SUM(I${dataStartRow}:I${lastDataRow})`, result: netDiffZak };
    totalRow.getCell(10).value = { formula: `SUM(J${dataStartRow}:J${lastDataRow})`, result: zakToKg(netDiffZak) };
    totalRow.getCell(7).numFmt = '#,##0';
    totalRow.getCell(8).numFmt = '#,##0';
    totalRow.getCell(9).numFmt = '+#,##0;-#,##0;0';
    totalRow.getCell(10).numFmt = '+#,##0;-#,##0;0';
    totalRow.getCell(9).font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: netDiffZak > 0 ? 'FF047857' : netDiffZak < 0 ? 'FFBE123C' : 'FF0F172A' },
    };
    totalRow.getCell(10).font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: netDiffZak > 0 ? 'FF047857' : netDiffZak < 0 ? 'FFBE123C' : 'FF0F172A' },
    };
  } else {
    totalRow.getCell(7).value = '-';
    totalRow.getCell(8).value = '-';
    totalRow.getCell(9).value = '-';
    totalRow.getCell(10).value = '-';
    for (let c = 7; c <= 10; c += 1) {
      totalRow.getCell(c).alignment = { vertical: 'middle', horizontal: 'center' };
    }
  }

  // Signature Block in Excel (Dibuat oleh Admin, Dicek oleh Wakil, Mengetahui Kepala Gudang)
  const sigStart = totalRowNum + 3;
  ws1.getRow(sigStart).height = 20;
  ws1.getRow(sigStart + 1).height = 20;
  ws1.getRow(sigStart + 2).height = 18;
  ws1.getRow(sigStart + 3).height = 18;
  ws1.getRow(sigStart + 4).height = 20;
  ws1.getRow(sigStart + 5).height = 18;

  const excelSigners: { startCol: number; endCol: number; caption: string; role: string }[] = [
    { startCol: 1, endCol: 4, caption: 'Dibuat Oleh,', role: 'Admin' },
    { startCol: 5, endCol: 8, caption: 'Dicek Oleh,', role: 'Wakil' },
    { startCol: 9, endCol: 12, caption: 'Mengetahui,', role: 'Kepala Gudang' },
  ];

  for (const s of excelSigners) {
    ws1.mergeCells(sigStart, s.startCol, sigStart, s.endCol);
    ws1.getCell(sigStart, s.startCol).value = s.caption;
    ws1.getCell(sigStart, s.startCol).font = { name: 'Calibri', size: 10, color: { argb: 'FF475569' } };
    ws1.getCell(sigStart, s.startCol).alignment = { horizontal: 'center', vertical: 'middle' };

    ws1.mergeCells(sigStart + 1, s.startCol, sigStart + 1, s.endCol);
    ws1.getCell(sigStart + 1, s.startCol).value = s.role;
    ws1.getCell(sigStart + 1, s.startCol).font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: 'FF0F172A' },
    };
    ws1.getCell(sigStart + 1, s.startCol).alignment = { horizontal: 'center', vertical: 'middle' };

    ws1.mergeCells(sigStart + 4, s.startCol, sigStart + 4, s.endCol);
    ws1.getCell(sigStart + 4, s.startCol).value = '( ________________________ )';
    ws1.getCell(sigStart + 4, s.startCol).font = {
      name: 'Calibri',
      size: 10,
      bold: true,
      color: { argb: 'FF0F172A' },
    };
    ws1.getCell(sigStart + 4, s.startCol).alignment = { horizontal: 'center', vertical: 'middle' };

    ws1.mergeCells(sigStart + 5, s.startCol, sigStart + 5, s.endCol);
    ws1.getCell(sigStart + 5, s.startCol).value = 'Tanggal: ..............................';
    ws1.getCell(sigStart + 5, s.startCol).font = {
      name: 'Calibri',
      size: 9,
      color: { argb: 'FF64748B' },
    };
    ws1.getCell(sigStart + 5, s.startCol).alignment = { horizontal: 'center', vertical: 'middle' };
  }

  // =========================================================================
  // SHEET 2: Riwayat Penyesuaian Stok Opname
  // =========================================================================
  if (opnameHistory.length > 0) {
    const ws2 = wb.addWorksheet('Riwayat Penyesuaian', {
      views: [{ state: 'frozen', ySplit: 5 }],
      pageSetup: {
        orientation: 'portrait',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
      },
    });

    ws2.columns = [
      { width: 6 },
      { width: 20 },
      { width: 17 },
      { width: 34 },
      { width: 11 },
      { width: 18 },
      { width: 14 },
      { width: 14 },
      { width: 16 },
      { width: 16 },
      { width: 30 },
      { width: 18 },
    ];

    ws2.mergeCells('A1:L1');
    ws2.getRow(1).height = 32;
    const h1 = ws2.getCell('A1');
    h1.value = 'RIWAYAT PENYESUAIAN STOK OPNAME — PT.BUKITMEGA MASABDI';
    h1.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
    h1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    h1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    ws2.getRow(2).height = 21;
    ws2.mergeCells('A2:B2');
    ws2.getCell('A2').value = 'Tanggal Ekspor';
    applyRangeBorderAndFill(ws2, 2, 1, 2, 'FFF1F5F9', { bold: true, color: { argb: 'FF475569' } }, { horizontal: 'left', indent: 1 });
    ws2.mergeCells('C2:E2');
    ws2.getCell('C2').value = exportedAt;
    applyRangeBorderAndFill(ws2, 2, 3, 5, 'FFFFFFFF', { color: { argb: 'FF0F172A' } }, { horizontal: 'left', indent: 1 });
    ws2.getCell('F2').value = 'Total Riwayat';
    applyRangeBorderAndFill(ws2, 2, 6, 6, 'FFF1F5F9', { bold: true, color: { argb: 'FF475569' } }, { horizontal: 'left', indent: 1 });
    ws2.mergeCells('G2:L2');
    ws2.getCell('G2').value = `${formatNumber(opnameHistory.length)} transaksi penyesuaian`;
    applyRangeBorderAndFill(ws2, 2, 7, 12, 'FFFFFFFF', { bold: true, color: { argb: 'FF0F172A' } }, { horizontal: 'left', indent: 1 });

    ws2.getRow(3).height = 8;

    // Blank separator row 4 -> header at row 5
    ws2.getRow(4).height = 4;

    const headers2 = [
      'No',
      'Tanggal & Waktu',
      'No. SKU',
      'Nama Barang',
      'Lokasi',
      'Jenis Penyesuaian',
      'Selisih (Zak)',
      'Selisih (Kg)',
      'Saldo Akhir (Zak)',
      'Saldo Akhir (Kg)',
      'Keterangan',
      'Petugas',
    ];
    const headerRow2 = ws2.getRow(5);
    headerRow2.height = 28;
    headers2.forEach((h, i) => {
      const cell = headerRow2.getCell(i + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      cell.border = HEADER_BORDER;
      cell.alignment = {
        vertical: 'middle',
        horizontal: i === 0 || i === 4 || i === 5 ? 'center' : i >= 6 && i <= 9 ? 'right' : 'left',
        wrapText: true,
      };
    });

    let netHistoryDiffZak = 0;
    const hStartRow = 6;
    opnameHistory.forEach((m, idx) => {
      const isSurplus = m.type === 'IN';
      const signedZak = isSurplus ? m.quantity : -m.quantity;
      const signedKg = zakToKg(signedZak);
      netHistoryDiffZak += signedZak;

      const rNum = hStartRow + idx;
      const excelRow = ws2.getRow(rNum);
      excelRow.height = 22;

      const rowFill = idx % 2 === 1 ? 'FFF8FAFC' : 'FFFFFFFF';
      const accentColor = isSurplus ? 'FF047857' : 'FFBE123C';

      const vals: (string | number)[] = [
        idx + 1,
        formatDateTime(m.occurredAtMs),
        m.sku,
        m.productName,
        m.rackCode,
        isSurplus ? 'Penyesuaian (+)' : 'Penyesuaian (-)',
        signedZak,
        signedKg,
        m.balanceAfter,
        zakToKg(m.balanceAfter),
        m.notes || m.counterparty || '-',
        m.operatorName,
      ];

      vals.forEach((val, colIdx) => {
        const c = colIdx + 1;
        const cell = excelRow.getCell(c);
        cell.value = val;
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFill } };
        cell.border = THIN_BORDER;

        const isDiff = c === 7 || c === 8;
        const isBal = c === 9 || c === 10;

        cell.font = {
          name: 'Calibri',
          size: 10,
          bold: c === 3 || c === 5 || c === 6 || isDiff,
          color: { argb: isDiff || c === 6 ? accentColor : 'FF0F172A' },
        };

        if (isDiff || isBal) {
          cell.numFmt = isDiff ? '+#,##0;-#,##0;0' : '#,##0';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else if (c === 1 || c === 5 || c === 6) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: c === 4 || c === 11 };
        }
      });
    });

    ws2.autoFilter = {
      from: { row: 5, column: 1 },
      to: { row: 5 + opnameHistory.length, column: 12 },
    };

    const hTotalNum = hStartRow + opnameHistory.length;
    const hTotalRow = ws2.getRow(hTotalNum);
    hTotalRow.height = 24;
    ws2.mergeCells(hTotalNum, 1, hTotalNum, 6);
    for (let c = 1; c <= 12; c += 1) {
      const cell = hTotalRow.getCell(c);
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      cell.border = TOTAL_BORDER;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF0F172A' } };
      cell.alignment = { vertical: 'middle', horizontal: c >= 7 && c <= 10 ? 'right' : 'left' };
    }
    hTotalRow.getCell(1).value = `TOTAL PENYESUAIAN BERSIH (${formatNumber(opnameHistory.length)} Transaksi)`;
    hTotalRow.getCell(1).alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

    const hLastRow = hStartRow + opnameHistory.length - 1;
    hTotalRow.getCell(7).value = { formula: `SUM(G${hStartRow}:G${hLastRow})`, result: netHistoryDiffZak };
    hTotalRow.getCell(8).value = { formula: `SUM(H${hStartRow}:H${hLastRow})`, result: zakToKg(netHistoryDiffZak) };
    hTotalRow.getCell(7).numFmt = '+#,##0;-#,##0;0';
    hTotalRow.getCell(8).numFmt = '+#,##0;-#,##0;0';
    const netHistColor = netHistoryDiffZak > 0 ? 'FF047857' : netHistoryDiffZak < 0 ? 'FFBE123C' : 'FF0F172A';
    hTotalRow.getCell(7).font = { name: 'Calibri', size: 10, bold: true, color: { argb: netHistColor } };
    hTotalRow.getCell(8).font = { name: 'Calibri', size: 10, bold: true, color: { argb: netHistColor } };
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const filename = `Laporan-Stok-Opname-${toIsoDateInput(new Date())}.xlsx`;
  triggerBlobDownload(blob, filename);
  return filename;
}

export function exportStokOpnameToPdf({
  rows,
  opnameHistory,
  summary,
  warehouseFilterLabel,
  searchQuery,
  operatorName,
  globalNote,
}: ExportStokOpnameParams): string {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 210
  const pageHeight = doc.internal.pageSize.getHeight(); // 297
  const marginX = 10;
  const contentWidth = pageWidth - marginX * 2; // 190
  const exportedAt = formatDateTime(Date.now());
  const rawOperator = operatorName.trim();
  const displayKaryawan = rawOperator && rawOperator !== 'Operator Gudang' ? rawOperator : '';

  // Top dark accent line
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 3.5, 'F');

  // Header Left
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(180, 83, 9); // amber-700
  doc.text('PT.BUKITMEGA MASABDI', marginX, 11);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text('LAPORAN STOK OPNAME', marginX, 17);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text('Cabang Semarang', marginX, 22);

  // Header Right Metadata Box
  const metaBoxW = 86;
  const metaBoxX = pageWidth - marginX - metaBoxW;
  const metaLines: [string, string][] = [
    ['Tanggal Laporan', exportedAt],
    ['Filter Zona', warehouseFilterLabel],
    ['Karyawan', displayKaryawan],
  ];
  if (searchQuery?.trim()) {
    metaLines.push(['Kata Kunci', `"${searchQuery.trim()}"`]);
  }
  const metaBoxH = 4 + metaLines.length * 4.6;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(metaBoxX, 8, metaBoxW, metaBoxH, 1.5, 1.5, 'FD');

  metaLines.forEach(([k, v], i) => {
    const y = 12 + i * 4.6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(k, metaBoxX + 2.5, y);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    const valStr = doc.splitTextToSize(`: ${v}`, metaBoxW - 28)[0] || `: ${v}`;
    doc.text(valStr, metaBoxX + 25.5, y);
  });

  let cursorY = Math.max(25.5, 8 + metaBoxH + 3);

  // Divider
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 4;

  // Global Note if present
  if (globalNote.trim()) {
    doc.setFillColor(254, 243, 199);
    doc.setDrawColor(245, 158, 11);
    const noteText = `Catatan Umum: ${globalNote.trim()}`;
    const wrappedNote = doc.splitTextToSize(noteText, contentWidth - 6);
    const noteH = 3.5 + wrappedNote.length * 4.2;
    doc.roundedRect(marginX, cursorY, contentWidth, noteH, 1, 1, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(146, 64, 14);
    doc.text(wrappedNote, marginX + 3, cursorY + 4.3);
    cursorY += noteH + 3.5;
  }

  // Executive Summary 5-Column Strip
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    tableWidth: contentWidth,
    theme: 'grid',
    head: [
      [
        'Total Lot Aktif',
        'Sudah Dihitung',
        'Sesuai Sistem',
        'Selisih Lebih (+)',
        'Selisih Kurang (-)',
      ],
    ],
    body: [
      [
        `${formatNumber(summary.total)} lot`,
        `${formatNumber(summary.counted)} / ${formatNumber(summary.total)} lot`,
        `${formatNumber(summary.matched)} lot`,
        `+${formatNumber(summary.surplusZak)} zak (+${formatNumber(zakToKg(summary.surplusZak))} kg)`,
        `-${formatNumber(summary.shortageZak)} zak (-${formatNumber(zakToKg(summary.shortageZak))} kg)`,
      ],
    ],
    styles: {
      font: 'helvetica',
      fontSize: 7.5,
      cellPadding: 1.8,
      halign: 'center',
      valign: 'middle',
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [71, 85, 105],
      fontStyle: 'bold',
      fontSize: 7,
    },
    bodyStyles: {
      fillColor: [255, 255, 255],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
    },
    didParseCell: (data) => {
      if (data.section === 'body') {
        if (data.column.index === 3) {
          data.cell.styles.textColor = [4, 120, 87];
        } else if (data.column.index === 4) {
          data.cell.styles.textColor = [190, 18, 60];
        }
      }
    },
  });

  const getLastFinalY = () =>
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? cursorY + 18;

  cursorY = getLastFinalY() + 6;

  // Section I Heading
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`I. DAFTAR KERTAS KERJA & HASIL STOK OPNAME (${formatNumber(rows.length)} LOT)`, marginX, cursorY);
  cursorY += 2.5;

  let totalSystemZak = 0;
  let totalPhysicalZak = 0;
  let hasAnyPhysical = false;

  const tableBody = rows.map((row, idx) => {
    const b = row.batch;
    totalSystemZak += b.remainingQty;
    const validPhysical = row.hasInput && row.kgRemainder === 0 && row.physicalZak !== null;
    if (validPhysical) {
      hasAnyPhysical = true;
      totalPhysicalZak += row.physicalZak!;
    }

    const sysText = `${formatNumber(b.remainingQty)} zak\n(${formatNumber(zakToKg(b.remainingQty))} kg)`;
    const physText = validPhysical
      ? `${formatNumber(row.physicalZak!)} zak\n(${formatNumber(zakToKg(row.physicalZak!))} kg)`
      : '_______ zak';

    let diffText = '—';
    if (validPhysical) {
      if (row.diffZak === 0) {
        diffText = '0 (Sesuai)';
      } else {
        const sign = row.diffZak > 0 ? '+' : '';
        diffText = `${sign}${formatNumber(row.diffZak)} zak\n(${sign}${formatNumber(zakToKg(row.diffZak))} kg)`;
      }
    }

    return [
      String(idx + 1),
      b.rackCode,
      b.sku,
      b.productName,
      sysText,
      physText,
      diffText,
      row.note.trim() || '-',
    ];
  });

  const netDiffZak = totalPhysicalZak - totalSystemZak;
  const netSign = netDiffZak > 0 ? '+' : '';

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    tableWidth: contentWidth,
    theme: 'grid',
    showHead: 'everyPage',
    showFoot: 'lastPage',
    head: [
      [
        'No',
        'Lokasi',
        'No. SKU',
        'Nama Barang',
        'Stok Sistem',
        'Stok Fisik',
        'Selisih',
        'Keterangan',
      ],
    ],
    body:
      tableBody.length > 0
        ? tableBody
        : [['', '-', '-', 'Tidak ada lot stok aktif pada filter ini.', '-', '-', '-', '-']],
    foot: [
      [
        {
          content: `TOTAL (${formatNumber(rows.length)} Lot Aktif)`,
          colSpan: 4,
          styles: { halign: 'right', fontStyle: 'bold' },
        },
        `${formatNumber(totalSystemZak)} zak\n(${formatNumber(zakToKg(totalSystemZak))} kg)`,
        hasAnyPhysical
          ? `${formatNumber(totalPhysicalZak)} zak\n(${formatNumber(zakToKg(totalPhysicalZak))} kg)`
          : '—',
        hasAnyPhysical
          ? `${netSign}${formatNumber(netDiffZak)} zak\n(${netSign}${formatNumber(zakToKg(netDiffZak))} kg)`
          : '—',
        '',
      ],
    ],
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      cellPadding: 1.6,
      valign: 'middle',
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
      textColor: [15, 23, 42],
    },
    headStyles: {
      fillColor: [30, 41, 59], // slate-800
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.4,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    footStyles: {
      fillColor: [226, 232, 240],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.4,
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 16, halign: 'center', fontStyle: 'bold' },
      2: { cellWidth: 24, halign: 'left', fontStyle: 'bold' },
      3: { cellWidth: 52, halign: 'left' },
      4: { cellWidth: 21, halign: 'right' },
      5: { cellWidth: 21, halign: 'right' },
      6: { cellWidth: 20, halign: 'right', fontStyle: 'bold' },
      7: { cellWidth: 27, halign: 'left' },
    },
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index === 6) {
        const raw = rows[data.row.index];
        if (raw && raw.hasInput && raw.kgRemainder === 0 && raw.physicalZak !== null) {
          if (raw.diffZak > 0) data.cell.styles.textColor = [4, 120, 87];
          else if (raw.diffZak < 0) data.cell.styles.textColor = [190, 18, 60];
          else data.cell.styles.textColor = [29, 78, 216];
        } else {
          data.cell.styles.textColor = [148, 163, 184];
        }
      }
      if (data.section === 'foot' && data.column.index === 6 && hasAnyPhysical) {
        if (netDiffZak > 0) data.cell.styles.textColor = [4, 120, 87];
        else if (netDiffZak < 0) data.cell.styles.textColor = [190, 18, 60];
      }
    },
  });

  cursorY = getLastFinalY() + 7;

  // Section II: Riwayat Penyesuaian (if any)
  if (opnameHistory.length > 0) {
    if (cursorY > pageHeight - 48) {
      doc.addPage();
      cursorY = 16;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      `II. RIWAYAT PENYESUAIAN STOK OPNAME TERBARU (${formatNumber(opnameHistory.length)} TRANSAKSI)`,
      marginX,
      cursorY
    );
    cursorY += 2.5;

    const historyRows = opnameHistory.map((m, idx) => {
      const isSurplus = m.type === 'IN';
      const sign = isSurplus ? '+' : '-';
      return [
        String(idx + 1),
        formatDateTime(m.occurredAtMs),
        `${m.sku}\n${m.productName}`,
        m.rackCode,
        `${sign}${formatNumber(m.quantity)} zak\n(${sign}${formatNumber(zakToKg(m.quantity))} kg)`,
        `${formatNumber(m.balanceAfter)} zak`,
        `${m.notes || m.counterparty || '-'}\nOleh: ${m.operatorName}`,
      ];
    });

    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, bottom: 16 },
      tableWidth: contentWidth,
      theme: 'grid',
      showHead: 'everyPage',
      head: [
        [
          'No',
          'Tanggal & Waktu',
          'SKU & Nama Barang',
          'Lokasi',
          'Selisih',
          'Saldo Akhir',
          'Keterangan & Petugas',
        ],
      ],
      body: historyRows,
      styles: {
        font: 'helvetica',
        fontSize: 7.2,
        cellPadding: 1.6,
        valign: 'middle',
        lineColor: [203, 213, 225],
        lineWidth: 0.25,
        textColor: [15, 23, 42],
      },
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.4,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { cellWidth: 9, halign: 'center' },
        1: { cellWidth: 28, halign: 'left' },
        2: { cellWidth: 54, halign: 'left' },
        3: { cellWidth: 16, halign: 'center', fontStyle: 'bold' },
        4: { cellWidth: 25, halign: 'right', fontStyle: 'bold' },
        5: { cellWidth: 22, halign: 'right' },
        6: { cellWidth: 36, halign: 'left' },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 4) {
          const m = opnameHistory[data.row.index];
          if (m) {
            data.cell.styles.textColor = m.type === 'IN' ? [4, 120, 87] : [190, 18, 60];
          }
        }
      },
    });

    cursorY = getLastFinalY() + 8;
  }

  // Official Signature Block: Dibuat oleh Admin, Dicek oleh Wakil, Mengetahui Kepala Gudang
  const signatureBlockHeight = 42;
  if (cursorY + signatureBlockHeight > pageHeight - 14) {
    doc.addPage();
    cursorY = 18;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(marginX, cursorY, contentWidth, signatureBlockHeight, 2, 2, 'FD');

  const sigColWidth = contentWidth / 3;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(marginX + sigColWidth, cursorY + 4, marginX + sigColWidth, cursorY + signatureBlockHeight - 4);
  doc.line(marginX + sigColWidth * 2, cursorY + 4, marginX + sigColWidth * 2, cursorY + signatureBlockHeight - 4);

  const pdfSigners: { caption: string; role: string }[] = [
    { caption: 'Dibuat Oleh,', role: 'Admin' },
    { caption: 'Dicek Oleh,', role: 'Wakil' },
    { caption: 'Mengetahui,', role: 'Kepala Gudang' },
  ];

  pdfSigners.forEach((signer, idx) => {
    const centerX = marginX + sigColWidth * (idx + 0.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(signer.caption, centerX, cursorY + 7, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(signer.role, centerX, cursorY + 12, { align: 'center' });

    doc.setDrawColor(71, 85, 105);
    doc.setLineWidth(0.35);
    doc.line(centerX - 22, cursorY + 29, centerX + 22, cursorY + 29);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text('( .................................. )', centerX, cursorY + 33.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text('Tanggal: ..........................', centerX, cursorY + 38.5, { align: 'center' });
  });

  // Page Footer on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 10, pageWidth - marginX, pageHeight - 10);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text('PT.BUKITMEGA MASABDI · Cabang Semarang · Laporan Stok Opname', marginX, pageHeight - 6);
    doc.text(`Halaman ${p} dari ${totalPages}`, pageWidth - marginX, pageHeight - 6, {
      align: 'right',
    });
  }

  const filename = `Laporan-Stok-Opname-${toIsoDateInput(new Date())}.pdf`;
  doc.save(filename);
  return filename;
}
