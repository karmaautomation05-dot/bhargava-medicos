import fitz
import sys
import json
import re

def parse_pdf_medicines(pdf_path):
    doc = fitz.open(pdf_path)
    all_pages_medicines = []
    
    last_brand = ""
    last_manufacturer = "Standard"

    for page_num in range(len(doc)):
        page = doc[page_num]
        words = page.get_text('words')
        if not words:
            continue

        # Group words by Y line (row)
        # Word: (x0, y0, x1, y1, text, block_no, line_no, word_no)
        lines_dict = {}
        for w in words:
            y_mid = (w[1] + w[3]) / 2.0
            matched_y = None
            for y_k in lines_dict:
                if abs(y_k - y_mid) < 4.5:
                    matched_y = y_k
                    break
            if matched_y is None:
                matched_y = y_mid
                lines_dict[matched_y] = []
            lines_dict[matched_y].append(w)

        sorted_y = sorted(lines_dict.keys())
        
        # 1. Detect header line
        header_y = None
        header_words = []

        for y in sorted_y:
            line_words = sorted(lines_dict[y], key=lambda x: x[0])
            line_text = " ".join(w[4] for w in line_words).lower()
            if (
                ('item' in line_text or 'medicine' in line_text or 'brand' in line_text or 'product' in line_text) and
                ('purch' in line_text or 'ptr' in line_text or 'mrp' in line_text or 'rate' in line_text or 'cost' in line_text or 'price' in line_text or 'ptc' in line_text)
            ):
                header_y = y
                header_words = line_words
                break

        # Group adjacent header words
        header_cols = []
        if header_words:
            curr_text = []
            curr_x0 = None
            curr_x1 = None
            for hw in header_words:
                if curr_x0 is None:
                    curr_x0 = hw[0]
                    curr_x1 = hw[2]
                    curr_text = [hw[4]]
                elif (hw[0] - curr_x1) < 22:
                    curr_text.append(hw[4])
                    curr_x1 = hw[2]
                else:
                    header_cols.append((" ".join(curr_text), curr_x0, curr_x1))
                    curr_x0 = hw[0]
                    curr_x1 = hw[2]
                    curr_text = [hw[4]]
            if curr_text:
                header_cols.append((" ".join(curr_text), curr_x0, curr_x1))

        # Build column x boundaries
        col_anchors = []
        for name, x0, x1 in header_cols:
            clean = re.sub(r'[^a-z0-9]', '', name.lower())
            role = 'other'
            if any(k in clean for k in ['sno', 's.no', 'sr', 'id']) and not any(k in clean for k in ['item', 'name']):
                role = 'sno'
            elif any(k in clean for k in ['company', 'mfg', 'mfr', 'make', 'producer', 'manufactur']):
                role = 'manufacturer'
            elif any(k in clean for k in ['item', 'brand', 'medicine', 'product', 'trade']) or (clean == 'name'):
                role = 'brand'
            elif any(k in clean for k in ['composition', 'generic', 'salt', 'molecule', 'formula']):
                role = 'generic'
            elif any(k in clean for k in ['purch', 'ptr', 'cost', 'cp']):
                role = 'ptr'
            elif any(k in clean for k in ['mrp', 'ptc', 'sell', 'sale', 'sp']):
                role = 'ptc'
            elif any(k in clean for k in ['balance', 'qty', 'stock', 'quantity']):
                role = 'qty'
            col_anchors.append({
                'role': role,
                'name': name,
                'x0': x0,
                'x1': x1
            })

        # Calculate midpoint cutoffs between consecutive column anchors
        col_cutoffs = []
        for i in range(len(col_anchors)):
            cur = col_anchors[i]
            prev_x = col_anchors[i-1]['x1'] if i > 0 else 0
            next_x = col_anchors[i+1]['x0'] if i < len(col_anchors) - 1 else 99999
            
            x_min = 0 if i == 0 else (prev_x + cur['x0']) / 2.0
            x_max = 99999 if i == len(col_anchors) - 1 else (cur['x1'] + next_x) / 2.0
            
            col_cutoffs.append({
                'role': cur['role'],
                'x_min': x_min,
                'x_max': x_max,
                'center': (cur['x0'] + cur['x1']) / 2.0
            })

        # Process each row
        for y in sorted_y:
            if header_y is not None and y <= header_y:
                continue
                
            line_words = sorted(lines_dict[y], key=lambda x: x[0])
            line_text = " ".join(w[4] for w in line_words).strip()
            if not line_text:
                continue

            lower_line = line_text.lower()
            if any(k in lower_line for k in ['total :', 'grand total', 'department total', 'end of report', 'printed on']):
                continue

            numbers_in_line = [w for w in line_words if re.search(r'[0-9]+', w[4])]
            if not numbers_in_line:
                continue

            cols = { 'sno': [], 'brand': [], 'manufacturer': [], 'generic': [], 'ptr': [], 'ptc': [], 'qty': [], 'other': [] }
            
            if col_cutoffs:
                for w in line_words:
                    w_mid = (w[0] + w[2]) / 2.0
                    w_text = w[4]
                    
                    assigned_role = None
                    for c in col_cutoffs:
                        if c['x_min'] <= w_mid < c['x_max']:
                            assigned_role = c['role']
                            break
                    if not assigned_role:
                        assigned_role = col_cutoffs[-1]['role'] if w_mid >= col_cutoffs[-1]['x_min'] else col_cutoffs[0]['role']

                    # Guard: If assigned to numeric column (ptr, ptc, qty) but word is pure letters, reassign to generic
                    if assigned_role in ['ptr', 'ptc', 'qty'] and not re.search(r'[0-9]', w_text):
                        assigned_role = 'generic'

                    # Guard: If assigned to sno but has letters, reassign to brand
                    if assigned_role == 'sno' and not re.match(r'^[0-9]+$', w_text):
                        assigned_role = 'brand'

                    cols[assigned_role].append(w_text)
            else:
                nums = [w[4] for w in line_words if re.search(r'^[0-9]+(?:\.[0-9]+)?$', w[4])]
                if len(nums) >= 2:
                    cols['ptr'] = [nums[-3]] if len(nums) >= 3 else [nums[0]]
                    cols['ptc'] = [nums[-2]] if len(nums) >= 3 else [nums[1]]
                    cols['qty'] = [nums[-1]]
                    text_words = [w[4] for w in line_words if w[4] not in nums]
                    cols['brand'] = text_words[:1]
                    cols['generic'] = text_words[1:]

            brand_str = " ".join(cols['brand']).strip()
            brand_str = re.sub(r'^[0-9]+[\.\)]?\s*', '', brand_str)
            mfr_str = " ".join(cols['manufacturer']).strip()
            gen_str = " ".join(cols['generic']).strip()
            
            ptr_str = "".join(cols['ptr']).strip()
            ptc_str = "".join(cols['ptc']).strip()
            qty_str = "".join(cols['qty']).strip()

            def clean_float(s, default=0.0):
                m = re.search(r'[0-9]+(?:\.[0-9]+)?', s.replace(',', ''))
                return float(m.group(0)) if m else default

            ptr_val = clean_float(ptr_str, 0.0)
            ptc_val = clean_float(ptc_str, ptr_val)
            qty_val = clean_float(qty_str, 100.0)

            if ptr_val == 0.0 and ptc_val == 0.0:
                continue

            if brand_str:
                last_brand = brand_str
                if mfr_str and mfr_str.upper() != 'NA':
                    last_manufacturer = mfr_str
                else:
                    last_manufacturer = mfr_str or 'Standard'
            elif last_brand and (gen_str or ptr_val > 0):
                brand_str = last_brand
                mfr_str = last_manufacturer
            else:
                continue

            if not mfr_str or mfr_str.upper() == 'NA':
                mfr_str = 'Standard'

            all_pages_medicines.append({
                'sno': len(all_pages_medicines) + 1,
                'id': f"MED-{len(all_pages_medicines) + 1}",
                'manufacturer': mfr_str,
                'brand': brand_str,
                'name': brand_str,
                'generic': gen_str or '-',
                'category': gen_str or '-',
                'ptr': ptr_val,
                'cost': ptr_val,
                'ptc': ptc_val,
                'sell': ptc_val,
                'qty': qty_val,
                'batch': '-',
                'expiry': '-'
            })

    # Deduplicate only completely duplicate entries (must match brand name, manufacturer, and exact rates)
    deduped_dict = {}
    for m in all_pages_medicines:
        b_key = re.sub(r'\s+', ' ', m['brand'].strip().lower())
        m_key = re.sub(r'\s+', ' ', (m['manufacturer'] or 'standard').strip().lower())
        ptr_key = f"{float(m['ptr']):.2f}"
        ptc_key = f"{float(m['ptc']):.2f}"
        key = f"{b_key}:::{m_key}:::{ptr_key}:::{ptc_key}"

        if key in deduped_dict:
            existing = deduped_dict[key]
            # Accumulate stock quantity
            existing['qty'] = round(existing['qty'] + m['qty'], 2)
            # Take generic if missing
            if (not existing['generic'] or existing['generic'] == '-') and m['generic'] and m['generic'] != '-':
                existing['generic'] = m['generic']
                existing['category'] = m['generic']
        else:
            deduped_dict[key] = { **m }

    deduped_list = list(deduped_dict.values())
    for idx, item in enumerate(deduped_list):
        item['sno'] = idx + 1
        item['id'] = f"MED-{idx + 1}"

    return deduped_list

if __name__ == '__main__':
    path = sys.argv[1] if len(sys.argv) > 1 else 'E:/Projects/medical-store-uploader/test_pharmacy_export.pdf'
    meds = parse_pdf_medicines(path)
    print(json.dumps({ 'success': True, 'count': len(meds), 'medicines': meds }, indent=2))
