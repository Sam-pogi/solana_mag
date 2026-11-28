import { formatDate } from './shared/format.js';
import { getPhotoPath } from './data.js';

// Downloads one full-size photo from the static site.
export async function downloadPhoto(photo, title)
{
    const path = getPhotoPath(photo);

    if (!path)
    {
        throw new Error('This photo has an invalid public file path.');
    }

    const blob = await fetchPhoto(path);
    const filename = `${safeFilename(title)}-${safeFilename(photo.id)}.jpg`;
    saveBlob(blob, filename);
}

// Packages all available full-size photos into a ZIP archive.
export async function downloadPhotosZip(record, projectName)
{
    if (!window.JSZip)
    {
        throw new Error('The ZIP library did not load. Check the connection or use its local copy.');
    }

    const zip = new window.JSZip();
    const photos = record.photos || [];

    if (!photos.length)
    {
        throw new Error('There are no photos to include in the ZIP file.');
    }

    for (let index = 0; index < photos.length; index += 1)
    {
        const photo = photos[index];
        const path = getPhotoPath(photo);

        if (!path)
        {
            throw new Error(`Photo ${index + 1} has an invalid public file path.`);
        }

        const blob = await fetchPhoto(path);
        const filename = `${String(index + 1).padStart(2, '0')}-${safeFilename(photo.id)}.jpg`;
        zip.file(filename, blob);
    }

    const archive = await zip.generateAsync({
        type: 'blob',
        compression: 'STORE'
    });
    saveBlob(archive, `${safeFilename(projectName)}-${safeFilename(record.id)}-photos.zip`);
}

// Creates a PDF with paginated remarks and full-size record photos.
export async function downloadRecordPdf(record, projectName)
{
    const PdfConstructor = window.jspdf?.jsPDF;

    if (!PdfConstructor)
    {
        throw new Error('The PDF library did not load. Check the connection or use its local copy.');
    }

    const pdf = new PdfConstructor({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4'
    });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 16;
    const contentWidth = pageWidth - margin * 2;
    let cursorY = margin;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(18);
    cursorY = writeWrappedText(pdf, record.activity_type || 'Activity', margin, cursorY,
        contentWidth, pageHeight, 9);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(11);
    cursorY += 3;
    cursorY = writeWrappedText(pdf, `Project: ${projectName}`, margin, cursorY,
        contentWidth, pageHeight, 6);
    cursorY = writeWrappedText(pdf, `Date: ${formatDate(record.date)}`, margin, cursorY,
        contentWidth, pageHeight, 6);
    cursorY = writeWrappedText(pdf, `Location: ${record.location || ''}`, margin, cursorY,
        contentWidth, pageHeight, 6);
    cursorY += 5;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13);
    cursorY = writeWrappedText(pdf, 'Remarks', margin, cursorY, contentWidth, pageHeight, 7);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(10);
    cursorY += 2;
    cursorY = writeWrappedText(pdf, record.remarks || 'No remarks.', margin, cursorY,
        contentWidth, pageHeight, 5);

    for (const photo of record.photos || [])
    {
        const photoPath = getPhotoPath(photo);

        if (!photoPath)
        {
            throw new Error('A photo has an invalid public file path and could not be added to the PDF.');
        }

        const photoData = await loadPhotoData(photoPath);
        pdf.addPage();
        const imageSize = fitImage(photoData.width, photoData.height,
            contentWidth, pageHeight - margin * 2);
        const imageX = (pageWidth - imageSize.width) / 2;

        pdf.addImage(photoData.dataUrl, 'JPEG', imageX, margin,
            imageSize.width, imageSize.height, undefined, 'FAST');
    }

    const filename = `${safeFilename(projectName)}-${safeFilename(record.id)}.pdf`;
    saveBlob(pdf.output('blob'), filename);
}

// Fetches an exported photo and rejects missing or unsuccessful responses.
async function fetchPhoto(path)
{
    const response = await fetch(path);

    if (!response.ok)
    {
        throw new Error('A photo could not be loaded. Please refresh and try again.');
    }

    return response.blob();
}

// Loads a fetched photo as a JPEG data URL for embedding in jsPDF.
async function loadPhotoData(path)
{
    const blob = await fetchPhoto(path);
    const imageBitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = imageBitmap.width;
    canvas.height = imageBitmap.height;
    const context = canvas.getContext('2d');

    if (!context)
    {
        imageBitmap.close();
        throw new Error('The browser could not prepare a photo for the PDF.');
    }

    context.drawImage(imageBitmap, 0, 0);
    imageBitmap.close();

    return {
        dataUrl: canvas.toDataURL('image/jpeg', 0.9),
        width: canvas.width,
        height: canvas.height
    };
}

// Writes text over multiple PDF pages without clipping long remarks.
function writeWrappedText(pdf, text, x, y, maxWidth, pageHeight, lineHeight)
{
    const lines = pdf.splitTextToSize(String(text), maxWidth);

    for (const line of lines)
    {
        if (y + lineHeight > pageHeight - 16)
        {
            pdf.addPage();
            y = 16;
        }

        pdf.text(line, x, y);
        y += lineHeight;
    }

    return y;
}

// Calculates a proportional image size bounded by a printable page area.
function fitImage(width, height, maxWidth, maxHeight)
{
    const scale = Math.min(maxWidth / width, maxHeight / height);

    return {
        width: width * scale,
        height: height * scale
    };
}

// Saves a blob using a temporary URL and revokes that URL after the click.
function saveBlob(blob, filename)
{
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() =>
    {
        URL.revokeObjectURL(url);
    }, 1000);
}

// Converts a value into a short portable download filename segment.
function safeFilename(value)
{
    const cleaned = String(value || 'activity')
        .normalize('NFKD')
        .replace(/[^\w.-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);

    return cleaned || 'activity';
}
