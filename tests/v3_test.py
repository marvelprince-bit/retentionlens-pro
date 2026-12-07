from playwright.sync_api import sync_playwright
import subprocess
errs=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    ctx=b.new_context(viewport={'width':1440,'height':900},accept_downloads=True); pg=ctx.new_page()
    pg.on('pageerror',lambda e:errs.append(str(e))); pg.on('console',lambda m: errs.append(m.text) if m.type=='error' and 'Failed to load' not in m.text else None)
    pg.goto('http://localhost:3000/'); pg.wait_for_selector('.chip'); pg.wait_for_timeout(500)
    pg.click('[data-sample=freshcrate]'); pg.wait_for_selector('#preview:not(.hidden)'); pg.click('#evaluate'); pg.wait_for_selector('#results.on:not(.pending)'); pg.wait_for_timeout(500)
    cards=pg.locator('#ws .wcard'); print('cards:', cards.count())
    print('states:', [c.inner_text().split('\n')[0:4] for c in [cards.nth(i) for i in range(cards.count())]])
    print('verdict state:', pg.inner_text('#vstatus').replace('\n',' '))
    # recovery assumption on A1
    pg.click('#ws [data-recq="A1"][data-v="100"]'); pg.wait_for_timeout(150)
    a1=[cards.nth(i).inner_text() for i in range(cards.count()) if 'Revert' in cards.nth(i).inner_text()][0]
    print('A1 with 100%:', ' | '.join([l for l in a1.split('\n') if any(k in l for k in ['$','%','ROI','Net'])][:8]))
    print('diff:', pg.inner_text('#diffBox').split('\n')[0])
    # select A1 and agree with system
    pg.check('#ws [data-sel="A1"]'); pg.wait_for_timeout(100)
    pg.click('#stDec [data-d="Approve pilot"]'); print('hint before name:', pg.inner_text('#stHint'))
    pg.fill('#stWho','E. Ikeme, VP Retention'); pg.wait_for_timeout(100)
    print('record enabled (agree):', pg.is_enabled('#stRecord'), '|', pg.inner_text('#stHint'))
    # now override: also select P and Approve
    pg.check('#ws [data-sel="P"]'); pg.click('#stDec [data-d="Approve"]'); pg.wait_for_timeout(100)
    print('gate box:', pg.inner_text('#stGate')[:200].replace('\n',' '))
    print('record enabled (override, no reason):', pg.is_enabled('#stRecord'), '|', pg.inner_text('#stHint'))
    pg.fill('#stWhy','Board mandate to defend share this quarter regardless of payback; reviewed with CFO.'); pg.check('#stAck'); pg.wait_for_timeout(100)
    print('record enabled (justified+ack):', pg.is_enabled('#stRecord'))
    print('combo:', pg.inner_text('#stCombo').replace('\n',' | ')[:260])
    pg.click('#stRecord'); pg.wait_for_timeout(200)
    print('recorded:', pg.inner_text('#stDone').replace('\n',' | ')[:260])
    # change assumption after recording
    pg.evaluate("const s=document.querySelector('#wi-margin_pct'); s.value=40; s.dispatchEvent(new Event('input',{bubbles:true}))"); pg.wait_for_timeout(150)
    print('after change:', 'changed after' in pg.inner_text('#stDone'), '| diff rows:', pg.locator('#diffBox tr').count()-1)
    with pg.expect_download(timeout=40000) as d: pg.click('#stDl')
    d.value.save_as('tests/receipt.pdf')
    pg.evaluate("document.querySelector('#wsCard').scrollIntoView({block:'start'}); window.scrollBy(0,-120)"); pg.wait_for_timeout(300); pg.screenshot(path='tests/v3_ws.png')
    pg.evaluate("document.querySelector('#studioCard').scrollIntoView({block:'start'}); window.scrollBy(0,-120)"); pg.wait_for_timeout(300); pg.screenshot(path='tests/v3_studio.png')
    b.close()
print('errors', errs)
