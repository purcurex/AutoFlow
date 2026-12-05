from pathlib import Path
import json,re,base64,html
ROOT=Path(__file__).resolve().parents[3]
HERE=Path(__file__).resolve().parent
shared=Path('/Library/VSCode/.hyperzone/html-style')
schema=json.loads((ROOT/'scripts/fop-local-field-matrix/lists.json').read_text())
# Resolve all 23 source scope descriptions by their explicit IDs; field catalog order differs.
ids=['sales-unpaid','sales-review','sales-stock','sales-rma','sales-exceptions','sales-completed','proc-fulfill-procurement','proc-purchase-procurement','proc-fulfill-procurement_shipping','proc-purchase-procurement_shipping','proc-fulfill-completed','proc-purchase-completed','proc-stock','proc-returns','allocation-allocation','allocation-allocation_review','allocation-completed','dispatch-pending','dispatch-completed','warehouse-inbound','warehouse-outbound','warehouse-completed','warehouse-returns']
scope=(ROOT/'docs/requirements/source/queue-scope-review.body.html').read_text()
rules={}
for i,key in enumerate(ids,1):
 m=re.search(r'data-readable-scope-id="Q%02d"[^>]*>(.*?)</tr>'%i,scope,re.S)
 if m:
  cells=re.findall(r'<td[^>]*>(.*?)</td>',m[1],re.S)
  rules[key]=html.unescape(re.sub('<[^>]+>','', ' '.join(cells[1:])))
for key in rules:
 if 'completed' in key or key=='sales-stock':rules[key]=rules[key].replace('默认近一月','默认近三月')
countries=re.search(r"new Set\('([^']+)'",(ROOT/'frontend/src/utils/shipping-country.ts').read_text())[1].split()
logo='data:image/svg+xml;base64,'+base64.b64encode((shared/'assets/hyperzone-logo.svg').read_bytes()).decode()
text=(HERE/'src/shell.html').read_text()
for key,value in {'/*__SHARED__*/':(shared/'theme.css').read_text(),'/*__STYLE__*/':(HERE/'src/style.css').read_text(),'/*__SCRIPT__*/':(HERE/'src/app.js').read_text(),'__SCHEMA__':json.dumps(schema,ensure_ascii=False),'__RULES__':json.dumps(rules,ensure_ascii=False),'__COUNTRIES__':json.dumps(countries),'__APPLOGO__':'data:image/png;base64,'+base64.b64encode((ROOT/'frontend/src/assets/hyperzone-logo.png').read_bytes()).decode(),'__LOGO__':logo}.items():text=text.replace(key,value)
out=HERE/'HyperZone移动端交互原型.html';out.write_text(text)
print(json.dumps({'file':str(out),'lists':len(schema),'fields':sum(len(x['fields']) for x in schema),'countries':len(countries),'bytes':out.stat().st_size},ensure_ascii=False))
