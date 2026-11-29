import fitz
from PIL import Image, ImageDraw, ImageFont
import os
import random
import math

def generate_qr_code_image(data_text):
    """Generate a clean synthetic QR code matrix graphic using PIL"""
    qr_size = 140
    modules = 25
    cell_size = qr_size // modules
    img = Image.new("RGBA", (qr_size, qr_size), (255, 255, 255, 255))
    draw = ImageDraw.Draw(img)

    random.seed(sum(ord(c) for c in data_text))

    def draw_finder(ox, oy):
        draw.rectangle([ox, oy, ox + 7*cell_size, oy + 7*cell_size], fill=(11, 37, 69))
        draw.rectangle([ox + cell_size, oy + cell_size, ox + 6*cell_size, oy + 6*cell_size], fill=(255, 255, 255))
        draw.rectangle([ox + 2*cell_size, oy + 2*cell_size, ox + 5*cell_size, oy + 5*cell_size], fill=(11, 37, 69))

    draw_finder(0, 0)
    draw_finder((modules - 7) * cell_size, 0)
    draw_finder(0, (modules - 7) * cell_size)

    for r in range(modules):
        for c in range(modules):
            if (r < 8 and c < 8) or (r < 8 and c >= modules - 8) or (r >= modules - 8 and c < 8):
                continue
            if (r == 6 or c == 6) or random.random() > 0.45:
                x = c * cell_size
                y = r * cell_size
                draw.rectangle([x, y, x + cell_size - 1, y + cell_size - 1], fill=(11, 37, 69))

    return img

def generate_barcode_image(code_text):
    """Generate a clean barcode graphic using PIL"""
    w, h = 180, 34
    img = Image.new("RGBA", (w, h), (255, 255, 255, 255))
    draw = ImageDraw.Draw(img)
    random.seed(sum(ord(c) for c in code_text))
    
    cur_x = 8
    while cur_x < w - 8:
        bar_w = random.choice([1, 2, 3])
        draw.rectangle([cur_x, 2, cur_x + bar_w, h - 6], fill=(15, 23, 42))
        cur_x += bar_w + random.choice([1, 2, 3])
        
    return img

def generate_official_emblem_seal():
    """Generate a high-res circular official UP State Drug Control Authority seal"""
    size = 240
    img = Image.new("RGBA", (size, size), (255, 255, 255, 0))
    draw = ImageDraw.Draw(img)

    gold = (195, 145, 45, 255)
    navy = (11, 37, 69, 255)
    cream = (254, 250, 238, 255)

    center = size // 2
    r_outer = 115
    r_inner = 106
    num_teeth = 48
    points = []
    for i in range(num_teeth * 2):
        angle = i * 3.14159 / num_teeth
        r = r_outer if i % 2 == 0 else r_inner
        px = center + r * math.cos(angle)
        py = center + r * math.sin(angle)
        points.append((px, py))
    draw.polygon(points, fill=gold)

    # Rings
    draw.ellipse([18, 18, size - 18, size - 18], fill=cream, outline=navy, width=3)
    draw.ellipse([26, 26, size - 26, size - 26], outline=gold, width=2)
    draw.ellipse([36, 36, size - 36, size - 36], outline=navy, width=1)
    draw.ellipse([48, 48, size - 48, size - 48], fill=(248, 243, 228, 255), outline=gold, width=2)

    # Central emblem star
    r_star = 26
    s_pts = []
    for k in range(16):
        ang = k * 3.14159 / 8
        sr = r_star if k % 2 == 0 else r_star * 0.55
        s_pts.append((center + sr * math.cos(ang), center + sr * math.sin(ang)))
    draw.polygon(s_pts, fill=navy, outline=gold)

    return img

def create_official_license():
    doc = fitz.open()
    width, height = 595.32, 841.92  # A4
    page = doc.new_page(width=width, height=height)

    # 1. Background
    bg_shape = page.new_shape()
    bg_shape.draw_rect(fitz.Rect(0, 0, width, height))
    bg_shape.finish(fill=fitz.pdfcolor["white"])
    bg_shape.commit()

    # 2. Ornate Double Borders (Deep Navy & Medical Gold)
    margin_outer = 16
    margin_inner = 21
    
    border_shape = page.new_shape()
    border_shape.draw_rect(fitz.Rect(margin_outer, margin_outer, width - margin_outer, height - margin_outer))
    border_shape.finish(color=(11/255, 37/255, 69/255), width=3.2)
    
    border_shape.draw_rect(fitz.Rect(margin_inner, margin_inner, width - margin_inner, height - margin_inner))
    border_shape.finish(color=(200/255, 155/255, 60/255), width=1.4)

    # Corner Decorative Squares
    corner_size = 9
    corners = [
        (margin_inner, margin_inner),
        (width - margin_inner - corner_size, margin_inner),
        (margin_inner, height - margin_inner - corner_size),
        (width - margin_inner - corner_size, height - margin_inner - corner_size)
    ]
    for cx, cy in corners:
        border_shape.draw_rect(fitz.Rect(cx, cy, cx + corner_size, cy + corner_size))
        border_shape.finish(fill=(200/255, 155/255, 60/255), color=(11/255, 37/255, 69/255), width=0.8)
    
    border_shape.commit()

    # 3. Soft Security Watermark in Center
    watermark_shape = page.new_shape()
    watermark_shape.draw_circle(fitz.Point(width/2, height/2 - 15), 115)
    watermark_shape.finish(color=(245/255, 240/255, 230/255), width=1.5)
    watermark_shape.commit()
    
    page.insert_text(fitz.Point(width/2 - 125, height/2 - 20), "FSDA · UTTAR PRADESH", fontsize=21, fontname="tibo", color=(235/255, 230/255, 215/255))
    page.insert_text(fitz.Point(width/2 - 95, height/2 + 2), "DRUG LICENSING AUTHORITY", fontsize=12, fontname="hebo", color=(235/255, 230/255, 215/255))
    page.insert_text(fitz.Point(width/2 - 75, height/2 + 18), "OFFICIAL LICENSE COPY", fontsize=10, fontname="helv", color=(235/255, 230/255, 215/255))

    # 4. Insert Hospital & NABH Logos
    assets_dir = os.path.join(os.path.dirname(os.path.dirname(__file__)), 'public', 'assets')
    logo_path = os.path.join(assets_dir, 'logo.png')
    nabh_path = os.path.join(assets_dir, 'nabh-logo.png')
    
    if os.path.exists(logo_path):
        page.insert_image(fitz.Rect(28, 26, 120, 58), filename=logo_path, keep_proportion=True)
    
    if os.path.exists(nabh_path):
        page.insert_image(fitz.Rect(width - 80, 26, width - 30, 60), filename=nabh_path, keep_proportion=True)

    # 5. Header Typography (Government of Uttar Pradesh)
    page.insert_text(fitz.Point(width/2 - 105, 38), "GOVERNMENT OF UTTAR PRADESH", fontsize=11, fontname="tibo", color=(15/255, 23/255, 42/255))
    page.insert_text(fitz.Point(width/2 - 145, 51), "FOOD SAFETY AND DRUG ADMINISTRATION DEPARTMENT", fontsize=9.5, fontname="tibo", color=(180/255, 83/255, 9/255))
    page.insert_text(fitz.Point(width/2 - 165, 63), "OFFICE OF THE ASSISTANT DRUGS CONTROLLER & LICENSING AUTHORITY", fontsize=8, fontname="tiro", color=(51/255, 65/255, 85/255))
    page.insert_text(fitz.Point(width/2 - 130, 74), "Kanpur Division, Sector-4, Kidwai Nagar, Kanpur (U.P.) - 208011", fontsize=7.5, fontname="tiro", color=(100/255, 116/255, 139/255))

    # Top divider
    div_shape = page.new_shape()
    div_shape.draw_line(fitz.Point(30, 80), fitz.Point(width - 30, 80))
    div_shape.finish(color=(200/255, 155/255, 60/255), width=1.0)
    div_shape.commit()

    # 6. Main Certificate Banner
    banner_rect = fitz.Rect(30, 85, width - 30, 124)
    b_shape = page.new_shape()
    b_shape.draw_rect(banner_rect)
    b_shape.finish(fill=(7/255, 27/255, 52/255), color=(200/255, 155/255, 60/255), width=1.0)
    b_shape.commit()

    page.insert_text(fitz.Point(width/2 - 170, 99), "COMPOSITE CERTIFICATE OF RETAIL DRUG LICENSES", fontsize=12, fontname="tibo", color=(255/255, 255/255, 255/255))
    page.insert_text(fitz.Point(width/2 - 142, 112), "FORM 20-B & FORM 21-B (ALLOPATHIC & BIOLOGICALS)", fontsize=9.5, fontname="hebo", color=(200/255, 155/255, 60/255))
    page.insert_text(fitz.Point(width/2 - 155, 121), "[ Granted under Rule 61(1) and Rule 61(2) of The Drugs and Cosmetics Rules, 1945 ]", fontsize=6.8, fontname="tiit", color=(203/255, 213/255, 225/255))

    # 7. License Key Numbers Table (2 Big Stat Cards)
    card1_rect = fitz.Rect(30, 129, width/2 - 4, 175)
    card2_rect = fitz.Rect(width/2 + 4, 129, width - 30, 175)
    
    c_shape = page.new_shape()
    c_shape.draw_rect(card1_rect)
    c_shape.finish(fill=(248/255, 250/255, 252/255), color=(203/255, 213/255, 225/255), width=0.8)
    c_shape.draw_rect(card2_rect)
    c_shape.finish(fill=(248/255, 250/255, 252/255), color=(203/255, 213/255, 225/255), width=0.8)
    c_shape.commit()

    # Card 1 Content (Form 20-B)
    page.insert_text(fitz.Point(40, 142), "FORM 20-B LICENSE NUMBER", fontsize=7.2, fontname="hebo", color=(100/255, 116/255, 139/255))
    page.insert_text(fitz.Point(40, 157), "UP78200002144", fontsize=12, fontname="hebo", color=(15/255, 23/255, 42/255))
    page.insert_text(fitz.Point(40, 169), "Old: 257/2012 · General Drugs (Non-Schedules C, C(1) & X)", fontsize=6.8, fontname="helv", color=(71/255, 85/255, 105/255))

    # Card 2 Content (Form 21-B)
    page.insert_text(fitz.Point(width/2 + 14, 142), "FORM 21-B LICENSE NUMBER", fontsize=7.2, fontname="hebo", color=(100/255, 116/255, 139/255))
    page.insert_text(fitz.Point(width/2 + 14, 157), "UP78210002144", fontsize=12, fontname="hebo", color=(15/255, 23/255, 42/255))
    page.insert_text(fitz.Point(width/2 + 14, 169), "Old: 258/2012 · Biological & Special Drugs (Schedules C & C(1))", fontsize=6.8, fontname="helv", color=(71/255, 85/255, 105/255))

    # 8. Main Details Block (Clean 2-Column Table with ample breathing space)
    table_y = 181
    
    def draw_clean_row(y, label, val, sub_note=None):
        row_shape = page.new_shape()
        r_rect = fitz.Rect(30, y, width - 30, y + 23)
        row_shape.draw_rect(r_rect)
        row_shape.finish(fill=(255/255, 255/255, 255/255), color=(226/255, 232/255, 240/255), width=0.6)
        row_shape.commit()
        
        page.insert_text(fitz.Point(38, y + 15), label, fontsize=7.8, fontname="hebo", color=(51/255, 65/255, 85/255))
        page.insert_text(fitz.Point(180, y + 15), val, fontsize=8.2, fontname="hebo", color=(15/255, 23/255, 42/255))
        if sub_note:
            page.insert_text(fitz.Point(width - 150, y + 15), sub_note, fontsize=7.5, fontname="helv", color=(71/255, 85/255, 105/255))

    # Section 1: Firm & Facility
    s1_shape = page.new_shape()
    s1_shape.draw_rect(fitz.Rect(30, table_y, width - 30, table_y + 15))
    s1_shape.finish(fill=(224/255, 231/255, 255/255), color=(199/255, 210/255, 254/255), width=0.5)
    s1_shape.commit()
    page.insert_text(fitz.Point(38, table_y + 11), "1. PARTICULARS OF THE LICENSEE & PREMISES", fontsize=7.2, fontname="hebo", color=(30/255, 58/255, 138/255))
    
    cur_y = table_y + 15
    draw_clean_row(cur_y, "Name of the Licensed Firm:", "M/s BHARGAVA MEDICOS (Prop. Gaurav Bhargava)", "In-House Hospital Pharmacy")
    cur_y += 23
    draw_clean_row(cur_y, "Parent Healthcare Entity:", "Bhargava Medical and Trauma Centre", "NABH Accredited Hospital")
    cur_y += 23
    draw_clean_row(cur_y, "Address of Licensed Premises:", "133/30 E, O Block Sabji Mandi, Kidwai Nagar, Kanpur - 208023", "Dist: Kanpur Nagar")
    cur_y += 23
    draw_clean_row(cur_y, "Nature of Facility:", "24x7 In-Hospital Retail Medical Store & Trauma Centre", "Emergency 24 Hrs")

    # Section 2: Pharmacy Incharge & Registered Pharmacist
    cur_y += 28
    s2_shape = page.new_shape()
    s2_shape.draw_rect(fitz.Rect(30, cur_y, width - 30, cur_y + 15))
    s2_shape.finish(fill=(254/255, 243/255, 199/255), color=(253/255, 230/255, 138/255), width=0.5)
    s2_shape.commit()
    page.insert_text(fitz.Point(38, cur_y + 11), "2. PHARMACY IN-CHARGE & REGISTERED PHARMACIST CREDENTIALS", fontsize=7.2, fontname="hebo", color=(146/255, 64/255, 14/255))

    cur_y += 15
    draw_clean_row(cur_y, "Pharmacy In-Charge:", "Mr. Ritesh Kumar Awasthi", "Mob: +91 8318329959")
    cur_y += 23
    draw_clean_row(cur_y, "Registered Pharmacist:", "Pharm. Moni Sahu", "Mob: +91 8090963660")
    cur_y += 23
    draw_clean_row(cur_y, "Pharmacy Council Reg. No.:", "reg/041025/0177249", "Renewed 19/01/2026 till 31/12/2030")

    # Section 3: Statutory Validity & Compliance
    cur_y += 28
    s3_shape = page.new_shape()
    s3_shape.draw_rect(fitz.Rect(30, cur_y, width - 30, cur_y + 15))
    s3_shape.finish(fill=(220/255, 252/255, 231/255), color=(187/255, 247/255, 208/255), width=0.5)
    s3_shape.commit()
    page.insert_text(fitz.Point(38, cur_y + 11), "3. VALIDITY, REFRIGERATION & STATUTORY CONDITIONS", fontsize=7.2, fontname="hebo", color=(22/255, 101/255, 52/255))

    cur_y += 15
    draw_clean_row(cur_y, "Certificate Number:", "GBKA322662L", "Issue Date: 30/06/2012")
    cur_y += 23
    draw_clean_row(cur_y, "License Validity Period:", "Renewed on 30/06/2022  till  29/06/2027", "Status: ACTIVE & VALID")
    cur_y += 23
    draw_clean_row(cur_y, "Refrigeration & Storage:", "Dedicated 2°C - 8°C Pharmaceutical Refrigerator", "Cold Chain Compliant")

    # Statutory Conditions Bullet Points
    cur_y += 27
    cond_box = fitz.Rect(30, cur_y, width - 30, cur_y + 68)
    cb_shape = page.new_shape()
    cb_shape.draw_rect(cond_box)
    cb_shape.finish(fill=(250/255, 250/255, 250/255), color=(226/255, 232/255, 240/255), width=0.6)
    cb_shape.commit()

    page.insert_text(fitz.Point(38, cur_y + 11), "STATUTORY DECLARATIONS & TERMS OF LICENSE:", fontsize=6.8, fontname="hebo", color=(71/255, 85/255, 105/255))
    page.insert_text(fitz.Point(38, cur_y + 22), "1. This license shall be displayed conspicuously in a prominent place open to the general public and hospital patients.", fontsize=6.5, fontname="helv", color=(100/255, 116/255, 139/255))
    page.insert_text(fitz.Point(38, cur_y + 32), "2. The licensee shall comply with all provisions of The Drugs and Cosmetics Act, 1940 and Drugs & Cosmetics Rules, 1945.", fontsize=6.5, fontname="helv", color=(100/255, 116/255, 139/255))
    page.insert_text(fitz.Point(38, cur_y + 42), "3. Dispensing of Schedule H, H1 & X prescription drugs shall take place solely under the direct supervision of the registered pharmacist.", fontsize=6.5, fontname="helv", color=(100/255, 116/255, 139/255))
    page.insert_text(fitz.Point(38, cur_y + 52), "4. Proper records of purchases and sales, batch numbers, and expiry registers must be maintained continuously for inspection.", fontsize=6.5, fontname="helv", color=(100/255, 116/255, 139/255))
    page.insert_text(fitz.Point(38, cur_y + 62), "5. Quality audit verified under NABH (National Accreditation Board for Hospitals & Healthcare Providers) hospital standards.", fontsize=6.5, fontname="helv", color=(100/255, 116/255, 139/255))

    # 9. Signatures & Digital Verification Footer
    footer_y = cur_y + 76
    
    # Left: Official Authority Signature & Stamp
    page.insert_text(fitz.Point(38, footer_y + 11), "LICENSING AUTHORITY & ASST. DRUGS CONTROLLER", fontsize=7.2, fontname="hebo", color=(15/255, 23/255, 42/255))
    page.insert_text(fitz.Point(38, footer_y + 21), "Food Safety & Drug Administration Department", fontsize=6.8, fontname="helv", color=(71/255, 85/255, 105/255))
    page.insert_text(fitz.Point(38, footer_y + 30), "Kanpur Division, Government of Uttar Pradesh", fontsize=6.8, fontname="helv", color=(71/255, 85/255, 105/255))
    page.insert_text(fitz.Point(38, footer_y + 43), "[ Digitally Signed & Approved on 01-Jan-2024 ]", fontsize=6.8, fontname="hebo", color=(22/255, 101/255, 52/255))

    # Center: Official Seal Image generated via PIL
    seal_img = generate_official_emblem_seal()
    seal_tmp_path = os.path.join(assets_dir, 'temp_seal.png')
    seal_img.save(seal_tmp_path)
    page.insert_image(fitz.Rect(width/2 - 28, footer_y - 6, width/2 + 28, footer_y + 50), filename=seal_tmp_path, keep_proportion=True)
    if os.path.exists(seal_tmp_path):
        os.remove(seal_tmp_path)

    # Right: Registered Pharmacist & In-Charge Box
    page.insert_text(fitz.Point(width - 195, footer_y + 11), "PHARMACY IN-CHARGE & PHARMACIST", fontsize=7.2, fontname="hebo", color=(15/255, 23/255, 42/255))
    page.insert_text(fitz.Point(width - 195, footer_y + 21), "Pharm. Moni Sahu / Mr. Ritesh Awasthi", fontsize=6.8, fontname="hebo", color=(30/255, 58/255, 138/255))
    page.insert_text(fitz.Point(width - 195, footer_y + 30), "Reg: reg/041025/0177249 (Till 31/12/2030)", fontsize=6.5, fontname="helv", color=(71/255, 85/255, 105/255))
    page.insert_text(fitz.Point(width - 195, footer_y + 43), "M/s Bhargava MEDICOS · Mob: +91 8090963660", fontsize=6.5, fontname="hebo", color=(100/255, 116/255, 139/255))

    # 10. QR code & Barcode at bottom
    qr_img = generate_qr_code_image("https://bhargava-medicos.hospital/verify?cert=GBKA322662L&dl=UP78200002144")
    qr_tmp_path = os.path.join(assets_dir, 'temp_qr.png')
    qr_img.save(qr_tmp_path)
    page.insert_image(fitz.Rect(38, height - 76, 78, height - 36), filename=qr_tmp_path, keep_proportion=True)
    if os.path.exists(qr_tmp_path):
        os.remove(qr_tmp_path)

    page.insert_text(fitz.Point(84, height - 60), "Scan QR to verify Drug License Certificate GBKA322662L", fontsize=6.5, fontname="hebo", color=(15/255, 23/255, 42/255))
    page.insert_text(fitz.Point(84, height - 50), "Verification: fsda.up.gov.in · License: UP78200002144 & UP78210002144", fontsize=6, fontname="cour", color=(71/255, 85/255, 105/255))
    page.insert_text(fitz.Point(84, height - 40), "Pharmacist Reg: reg/041025/0177249 · Contact: +91 8090963660 / +91 8318329959", fontsize=6, fontname="cour", color=(100/255, 116/255, 139/255))

    # Bottom security barcode
    bc_img = generate_barcode_image("UP78200002144-UP78210002144")
    bc_tmp_path = os.path.join(assets_dir, 'temp_bc.png')
    bc_img.save(bc_tmp_path)
    page.insert_image(fitz.Rect(width - 165, height - 74, width - 35, height - 42), filename=bc_tmp_path, keep_proportion=True)
    if os.path.exists(bc_tmp_path):
        os.remove(bc_tmp_path)
        
    page.insert_text(fitz.Point(width - 160, height - 35), "* UP78200002144-UP78210002144 *", fontsize=6, fontname="cour", color=(100/255, 116/255, 139/255))

    # Save output to both destination paths
    out1 = os.path.join(assets_dir, 'bhargava_medicos_drug_license.pdf')
    out2 = os.path.join(assets_dir, 'sample_license.pdf')
    
    doc.save(out1, deflate=True)
    doc.save(out2, deflate=True)
    doc.close()
    print(f"Generated official drug license successfully at:\n  {out1}\n  {out2}")

if __name__ == "__main__":
    create_official_license()
