import os
from playwright.sync_api import sync_playwright
OUT='/home/claude/rlpro/public/samples'
CSS="""body{margin:0;font-family:Segoe UI,Helvetica,Arial,sans-serif;background:#f4f6f9;color:#1c2633}
.wrap{padding:22px 26px}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:14px}
h1{font-size:20px;margin:0}.sub{color:#5b6b7f;font-size:12.5px}.grid{display:grid;gap:12px}
.card{background:#fff;border:1px solid #dfe5ec;border-radius:8px;padding:12px 14px}
.k{font-size:11.5px;color:#5b6b7f;text-transform:uppercase;letter-spacing:.04em}.v{font-size:24px;font-weight:700;margin-top:2px}
.d{font-size:12px;margin-top:2px}.bad{color:#c0392b}.ok{color:#1e8449}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{text-align:left;padding:6px 6px;border-bottom:1px solid #edf0f4}th{color:#5b6b7f;font-weight:600;font-size:12px}
.bar{height:10px;background:#e6ebf1;border-radius:5px;overflow:hidden}.bar i{display:block;height:100%}
.note{font-size:12px;color:#5b6b7f;margin-top:8px}.tag{display:inline-block;font-size:11px;padding:2px 7px;border-radius:10px;background:#fdecea;color:#c0392b;font-weight:600}
"""
def page(body): return f"<html><head><style>{CSS}</style></head><body><div class='wrap'>{body}</div></body></html>"

fresh=page("""
<div class='top'><div><h1>FreshCrate Ops & Retention Dashboard</h1><div class='sub'>Weekly meal kit subscriptions | Period: Aug 1 to Nov 30, 2026 | Source: Ops BI</div></div><div class='sub'>Exported Dec 2, 2026</div></div>
<div class='grid' style='grid-template-columns:repeat(4,1fr)'>
 <div class='card'><div class='k'>Active subscribers (at-risk cohort)</div><div class='v'>6,000</div><div class='d'>Received 1+ box in Oct</div></div>
 <div class='card'><div class='k'>Monthly retention</div><div class='v bad'>71%</div><div class='d bad'>was 86% in Aug</div></div>
 <div class='card'><div class='k'>On-time delivery, Southwest zone</div><div class='v bad'>82%</div><div class='d bad'>was 97% before Sep 15</div></div>
 <div class='card'><div class='k'>Avg revenue / subscriber / month</div><div class='v'>$240</div><div class='d'>4 boxes x $60 | contribution margin 32%</div></div>
</div>
<div class='grid' style='grid-template-columns:1.15fr 1fr;margin-top:12px'>
 <div class='card'><div class='k'>On-time delivery by week, Southwest zone</div>
  <table><tr><th>Week</th><th>Carrier</th><th>On-time</th><th style='width:200px'></th></tr>
  <tr><td>Aug 25</td><td>PrimeHaul</td><td>97.4%</td><td><div class='bar'><i style='width:97%;background:#2e86de'></i></div></td></tr>
  <tr><td>Sep 8</td><td>PrimeHaul</td><td>96.9%</td><td><div class='bar'><i style='width:97%;background:#2e86de'></i></div></td></tr>
  <tr><td>Sep 22</td><td>SwiftRoute <span class='tag'>switched Sep 15</span></td><td>84.1%</td><td><div class='bar'><i style='width:84%;background:#e67e22'></i></div></td></tr>
  <tr><td>Oct 6</td><td>SwiftRoute</td><td>81.2%</td><td><div class='bar'><i style='width:81%;background:#e67e22'></i></div></td></tr>
  <tr><td>Oct 20</td><td>SwiftRoute</td><td>80.7%</td><td><div class='bar'><i style='width:81%;background:#e67e22'></i></div></td></tr>
  <tr><td>Nov 3</td><td>SwiftRoute</td><td>82.0%</td><td><div class='bar'><i style='width:82%;background:#e67e22'></i></div></td></tr></table>
  <div class='note'>Switch applied to Southwest zone (TX, OK, NM, AZ) only. Other zones unchanged at 96 to 97%.</div></div>
 <div class='card'><div class='k'>Cancellation reasons (share of cancellations)</div>
  <table><tr><th>Reason</th><th>Aug</th><th>Nov</th></tr>
  <tr><td>Late or warm box</td><td>9%</td><td class='bad'><b>41%</b></td></tr>
  <tr><td>Too expensive</td><td>14%</td><td>12%</td></tr>
  <tr><td>Not enough time to cook</td><td>31%</td><td>19%</td></tr>
  <tr><td>Menu variety</td><td>22%</td><td>14%</td></tr>
  <tr><td>Other</td><td>24%</td><td>14%</td></tr></table>
  <div class='k' style='margin-top:12px'>Retention by zone, Nov</div>
  <table><tr><th>Zone</th><th>Aug</th><th>Nov</th></tr>
  <tr><td>Southwest (SwiftRoute)</td><td>85%</td><td class='bad'><b>58%</b></td></tr>
  <tr><td>All other zones</td><td>86%</td><td>84%</td></tr></table></div>
</div>""")

roast=page("""
<div class='top'><div><h1>RoastCraft Direct: Repeat Purchase Funnel</h1><div class='sub'>90-day cohort of first-time buyers (n = 4,800) | Q4 vs prior quarter</div></div><div class='sub'>Store analytics</div></div>
<div class='grid' style='grid-template-columns:repeat(4,1fr)'>
 <div class='card'><div class='k'>2nd purchase rate</div><div class='v bad'>9.0%</div><div class='d bad'>prior quarter 17.5% (840 buyers)</div></div>
 <div class='card'><div class='k'>Repeat buyers</div><div class='v'>432</div><div class='d'>of 4,800 first-time buyers</div></div>
 <div class='card'><div class='k'>Average order value</div><div class='v'>$68</div><div class='d'>contribution margin 58%</div></div>
 <div class='card'><div class='k'>Shipping fee</div><div class='v bad'>$9.50</div><div class='d bad'>raised from $5.00 on Oct 1</div></div>
</div>
<div class='card' style='margin-top:12px'><div class='k'>Funnel, 90 days after first order</div>
<table><tr><th>Step</th><th>Customers</th><th>Rate</th><th>Prior quarter</th></tr>
<tr><td>Opened win-back email</td><td>1,920</td><td>40.0%</td><td>41.2%</td></tr>
<tr><td>Visited store</td><td>1,410</td><td>29.4%</td><td>30.1%</td></tr>
<tr><td>Reached cart / checkout</td><td>912</td><td>19.0%</td><td>23.0%</td></tr>
<tr><td>Completed 2nd purchase</td><td>432</td><td>9.0%</td><td>17.5%</td></tr></table>
<div class='note'>Cart to purchase abandonment: 52.6% this quarter vs 24% prior quarter.</div></div>""")

ledger=page("""
<div class='top'><div><h1>LedgerLoop Customer Success: Renewal Risk Review</h1><div class='sub'>Mid-market AP automation accounts renewing Jan to Mar 2027 | 45 accounts</div></div><div class='sub'>CS Health export</div></div>
<div class='grid' style='grid-template-columns:repeat(4,1fr)'>
 <div class='card'><div class='k'>Accounts up for renewal</div><div class='v'>45</div><div class='d'>avg ACV $24,000 | gross margin 80%</div></div>
 <div class='card'><div class='k'>Forecast renewal rate</div><div class='v bad'>62%</div><div class='d bad'>historical 88%</div></div>
 <div class='card'><div class='k'>Accounts flagged red</div><div class='v bad'>17</div><div class='d'>health score under 40</div></div>
 <div class='card'><div class='k'>Open P1 bugs</div><div class='v bad'>2</div><div class='d bad'>QuickBooks sync, open 19 days</div></div>
</div>
<div class='grid' style='grid-template-columns:1.2fr 1fr;margin-top:12px'>
<div class='card'><div class='k'>Red accounts: signals</div>
<table><tr><th>Signal</th><th>Red accounts affected</th></tr>
<tr><td>Champion (controller or AP lead) left since July</td><td><b>9 of 17</b></td></tr>
<tr><td>Weekly active users down more than 40%</td><td>14 of 17</td></tr>
<tr><td>Hit QuickBooks sync error after v4.2 release (Oct 14)</td><td>11 of 17</td></tr>
<tr><td>Asked about price in last QBR</td><td>3 of 17</td></tr></table></div>
<div class='card'><div class='k'>Latest note from a red account</div>
<div style='font-size:13px;line-height:1.45;margin-top:6px'>"Since the October update our invoices stop syncing to QuickBooks and my team re-keys them by hand. Our new controller is asking why we pay for this. A discount does not fix the sync."<br><span class='sub'>VP Finance, Harbor &amp; Pine Distributors, Nov 18</span></div></div>
</div>""")

with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    for name,html,h in [('freshcrate',fresh,640),('roastcraft',roast,470),('ledgerloop',ledger,480)]:
        pg=b.new_page(viewport={'width':1200,'height':h},device_scale_factor=1.5)
        pg.set_content(html); pg.screenshot(path=f'{OUT}/{name}.png',full_page=True)
    b.close()
