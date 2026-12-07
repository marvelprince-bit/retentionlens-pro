import sys, json
from playwright.sync_api import sync_playwright
errs=[]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_page(viewport={'width':1366,'height':900})
    pg.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:3000/'); pg.wait_for_selector('.chip')
    pg.screenshot(path='tests/s0_home.png', full_page=False)
    pg.click('[data-sample=freshcrate]'); pg.wait_for_selector('#preview:not(.hidden)')
    pg.click('#evaluate'); pg.wait_for_selector('#results.on', timeout=15000)
    print('verdict:', pg.inner_text('#vstatus'), '|', pg.inner_text('#vadj'))
    print('eco rows:', pg.inner_text('#ecoTable')[:900])
    print('notes:', pg.inner_text('#ecoNotes'))
    pg.screenshot(path='tests/s1_results.png', full_page=True)
    # edit discount to 10
    pg.evaluate("document.querySelector('#ecoCard details').open=true"); inp=pg.locator('#ecoTable input[data-iv=P][data-cost=discount_pct]'); inp.fill('10')
    print('stale on:', pg.is_visible('#stale'))
    print('P row after edit:', pg.inner_text('#ecoTable tr:nth-child(2)')[:400])
    # missing cost on A2
    print('A2:', pg.inner_text('#ecoTable tr:nth-child(4)')[:300])
    pg.locator('#ecoTable input[data-iv=A2][data-cost=per_conversion_cost]').fill('10')
    print('A2 after:', pg.inner_text('#ecoTable tr:nth-child(4)')[-200:])
    pg.click('#reassess'); pg.wait_for_timeout(800)
    print('stale after reassess:', pg.is_visible('#stale'))
    pg.click('.star[data-r="4"]'); pg.fill('#fbText','useful'); pg.click('#fbSave'); print('fb:', pg.inner_text('#fbCount'))
    pg.click('[data-open=kbDrawer]'); pg.wait_for_timeout(300); print('kb entries:', pg.locator('#kbAll .kbrow').count())
    pg.keyboard.press('Escape')
    pg.set_viewport_size({'width':390,'height':844}); pg.wait_for_timeout(300); pg.screenshot(path='tests/s2_mobile.png', full_page=False)
    b.close()
print('ERRORS:', errs)
