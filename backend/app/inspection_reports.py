"""Authenticated, read-only inspection report summaries for InfraScan."""
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session, joinedload
from app.auth import current_user
from app.inspection_history import inspection_read_scope
from app.database import SessionLocal
from app.models import Inspection, User
from io import BytesIO, StringIO
from pathlib import Path
import csv
from html import escape


router = APIRouter(prefix="/api/reports", tags=["Inspection Reports"])

def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

@router.get("/inspections/{inspection_id}")
def inspection_report(inspection_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    record = (db.query(Inspection).options(joinedload(Inspection.asset))
              .filter(Inspection.id == inspection_id, inspection_read_scope(user)).first())
    if record is None:
        raise HTTPException(status_code=404, detail="Inspection not found")
    asset = record.asset
    results = record.yolo_results or {}
    segmentation = results.get("unet") or {}
    geometry = segmentation.get("geometry") or {}
    multiclass = results.get("multiclass") or {}
    severity = results.get("severity") or {}
    return {
        "report_type": "Infrastructure Inspection Summary",
        "inspection_id": record.id,
        "inspection_date": record.created_at.isoformat() if record.created_at else None,
        "asset": {"id": asset.id, "name": asset.name, "type": asset.type,
                  "location": asset.location, "condition": asset.condition,
                  "latitude": asset.latitude, "longitude": asset.longitude},
        "image_filename": record.image_filename,
        "image_url": f"/api/inspections/{record.id}/image" if record.image_path else None,
        "notes": record.notes,
        "quality": record.quality_results,
        "preprocessing": record.preprocessing_results,
        "detection": {"total_cracks": results.get("total_cracks")},
        "multiclass": {"class_counts": multiclass.get("class_counts"),
                       "total_detections": multiclass.get("total_detections")},
        "segmentation": {"crack_percentage": segmentation.get("crack_percentage"),
                         "geometry": geometry},
        "crack_type": results.get("crack_type"),
        "severity": {"severity_score": severity.get("severity_score"),
                     "severity_level": severity.get("severity_level"),
                     "recommendation": severity.get("recommendation")},
        "calibration": results.get("calibration"),
        "xai": results.get("efficientnetv2_xai"),
        "disclaimer": "AI outputs are preliminary and are not verified structural safety assessments. Physical measurements require valid calibration."
    }


# All export endpoints use the same ownership check and saved report fields.
def _owned_report(inspection_id: int, user: User, db: Session):
    record = (db.query(Inspection).options(joinedload(Inspection.asset))
              .filter(Inspection.id == inspection_id, inspection_read_scope(user)).first())
    if record is None:
        raise HTTPException(status_code=404, detail="Inspection not found")
    return record, inspection_report(inspection_id, user, db)


def _report_rows(data):
    asset = data.get("asset") or {}
    detection = data.get("detection") or {}
    segmentation = data.get("segmentation") or {}
    geometry = segmentation.get("geometry") or {}
    severity = data.get("severity") or {}
    multiclass = data.get("multiclass") or {}
    quality = data.get("quality") or {}
    crack_type = data.get("crack_type") or {}
    rows = [
        ("Inspection", "Inspection ID", data.get("inspection_id")),
        ("Inspection", "Recorded date", data.get("inspection_date")),
        ("Asset", "Asset ID", asset.get("id")),
        ("Asset", "Name", asset.get("name")),
        ("Asset", "Type", asset.get("type")),
        ("Asset", "Location", asset.get("location")),
        ("Asset", "Recorded condition", asset.get("condition")),
        ("Asset", "Latitude", asset.get("latitude")),
        ("Asset", "Longitude", asset.get("longitude")),
        ("Inspection", "Image filename", data.get("image_filename")),
        ("Detection", "YOLO crack boxes", detection.get("total_cracks")),
        ("Segmentation", "U-Net crack coverage (%)", segmentation.get("crack_percentage")),
        ("Geometry", "Crack area (px²)", geometry.get("crack_area_pixels")),
        ("Geometry", "Crack length (px)", geometry.get("crack_length_pixels")),
        ("Geometry", "Average width (px)", geometry.get("average_width_pixels")),
        ("Geometry", "Maximum width (px)", geometry.get("maximum_width_pixels")),
    ]
    for key, value in sorted((multiclass.get("class_counts") or {}).items()):
        rows.append(("Damage categories", f"{key} detections", value))
    rows.extend([
        ("Damage categories", "Total detections", multiclass.get("total_detections")),
        ("Severity", "Severity score (/100)", severity.get("severity_score")),
        ("Severity", "Severity level", severity.get("severity_level")),
        ("Severity", "Recommendation", severity.get("recommendation")),
        ("Additional results", "Crack type", crack_type.get("predicted_class") or crack_type.get("class_name")),
        ("Additional results", "Image quality status", quality.get("qc_status")),
        ("Additional results", "Calibration", "Available" if data.get("calibration") else "Not available"),
        ("Additional results", "Explainable AI", "Available" if data.get("xai") else "Not available"),
        ("Inspection", "Notes", data.get("notes")),
        ("Notice", "Disclaimer", data.get("disclaimer")),
    ])
    return [(section, label, "Not available" if value is None or value == "" else value)
            for section, label, value in rows]


def _safe_spreadsheet_text(value):
    # Prevent spreadsheet software from interpreting untrusted text as formulas.
    text = str(value)
    return "'" + text if text.lstrip().startswith(("=", "+", "-", "@", "\t", "\r")) else text


@router.get("/inspections/{inspection_id}/csv")
def download_inspection_csv(inspection_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _, data = _owned_report(inspection_id, user, db)
    output = StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["Section", "Field", "Value"])
    for section, field, value in _report_rows(data):
        writer.writerow([section, field, _safe_spreadsheet_text(value) if isinstance(value, str) else value])
    return Response(content="\ufeff" + output.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="infrascan-inspection-{inspection_id}.csv"',
                             "Cache-Control": "no-store"})


@router.get("/inspections/{inspection_id}/xlsx")
def download_inspection_xlsx(inspection_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.utils import get_column_letter
    _, data = _owned_report(inspection_id, user, db)
    wb = Workbook()
    ws = wb.active
    ws.title = "Inspection Summary"
    ws.append(["InfraScan — Infrastructure Inspection Summary"])
    ws.merge_cells("A1:C1")
    ws["A1"].font = Font(size=16, bold=True, color="FFFFFF")
    ws["A1"].fill = PatternFill("solid", fgColor="123C80")
    ws.row_dimensions[1].height = 32
    ws.append(["Section", "Field", "Value"])
    for cell in ws[2]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor="2563EB")
    for section, field, value in _report_rows(data):
        ws.append([section, field, _safe_spreadsheet_text(value) if isinstance(value, str) else value])
    ws.freeze_panes = "A3"
    ws.auto_filter.ref = f"A2:C{ws.max_row}"
    for column, width in (("A", 24), ("B", 34), ("C", 72)):
        ws.column_dimensions[column].width = width
    for row in ws.iter_rows(min_row=3):
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=True)
        if row[0].row % 2 == 1:
            for cell in row:
                cell.fill = PatternFill("solid", fgColor="F1F5FA")
    output = BytesIO()
    wb.save(output)
    return Response(content=output.getvalue(),
                    media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    headers={"Content-Disposition": f'attachment; filename="infrascan-inspection-{inspection_id}.xlsx"',
                             "Cache-Control": "no-store"})


@router.get("/inspections/{inspection_id}/pdf")
def download_inspection_pdf(inspection_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, Image, KeepTogether
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.enums import TA_CENTER
    from reportlab.lib.utils import ImageReader
    from reportlab.lib.units import inch
    record, data = _owned_report(inspection_id, user, db)
    output = BytesIO()
    doc = SimpleDocTemplate(output, pagesize=(595.28, 841.89),
                            leftMargin=44, rightMargin=44, topMargin=45, bottomMargin=45)
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle(name="InfraTitle", parent=styles["Title"], fontSize=19,
                              textColor=colors.HexColor("#123C80"), spaceAfter=14))
    styles.add(ParagraphStyle(name="InfraCell", parent=styles["BodyText"], fontSize=9, leading=13))
    styles.add(ParagraphStyle(name="InfraSection", parent=styles["Heading2"], fontSize=11,
                              textColor=colors.HexColor("#123C80"), spaceBefore=15, spaceAfter=7))
    story = [Paragraph("InfraScan | Inspection Report", styles["InfraTitle"]),
             Paragraph(f"Inspection #{inspection_id}", styles["Heading2"]), Spacer(1, 8)]
    image_path = None
    if record.image_path:
        candidate = Path(__file__).resolve().parents[1] / "inspection_images" / Path(record.image_path).name
        if candidate.is_file() and candidate.suffix.lower() in (".png", ".jpg", ".jpeg"):
            image_path = candidate
    if image_path:
        try:
            from PIL import Image as PILImage
            with PILImage.open(image_path) as im:
                width, height = im.size
            scale = min(310 / width, 220 / height)
            story.append(Image(str(image_path), width=width * scale, height=height * scale))
            story.append(Spacer(1, 10))
        except (OSError, ValueError):
            pass
    last_section = None
    for section, field, value in _report_rows(data):
        if section != last_section:
            story.append(Paragraph(escape(section), styles["InfraSection"]))
            last_section = section
        display = escape(str(value)).replace("\n", "<br/>")
        table = Table([[Paragraph(escape(field), styles["InfraCell"]),
                        Paragraph(display, styles["InfraCell"])]], colWidths=[185, 315], hAlign="LEFT")
        table.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (0, 0), colors.HexColor("#F1F5FA")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("BOX", (0, 0), (-1, -1), 0.35, colors.HexColor("#DEE5EF")),
            ("LEFTPADDING", (0, 0), (-1, -1), 9),
            ("RIGHTPADDING", (0, 0), (-1, -1), 9),
            ("TOPPADDING", (0, 0), (-1, -1), 6),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ]))
        story.append(table)
    doc.build(story)
    return Response(content=output.getvalue(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="infrascan-inspection-{inspection_id}.pdf"',
                             "Cache-Control": "no-store"})
