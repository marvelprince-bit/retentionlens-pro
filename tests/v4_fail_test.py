# Failure-path UI test: run against the local server WITHOUT AI keys and without RL_MOCK.
# Every AI call fails, so the app must fall back to the last verified run (where one exists) or show a recoverable error.
import sys
from playwright.sync_api import sync_playwright
R=[]
def check(n,c,i=""): R.append(bool(c)); print(("PASS " if c else "FAIL ")+n+("" if c else f" [{i}]"))
with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_page(viewport={'width':1440,'height':900})
    errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
    pg.goto('http://localhost:3000/'); pg.wait_for_selector('.chip'); pg.wait_for_timeout(400)
    pg.click('[data-sample=freshcrate]'); pg.wait_for_timeout(1200); pg.click('#evaluate')
    pg.wait_for_selector('#results.on',timeout=30000); pg.wait_for_timeout(600)
    check("AI down: falls back to last verified run, clearly labeled", pg.is_visible('#savedNote') and 'did not respond' in pg.inner_text('#savedNote'))
    check("fallback still fully interactive (numbers live)", '$29,820' in pg.inner_text('#cmp'), pg.inner_text('#cmp')[:200])
    pg.click('[data-sample=pulsefit]'); pg.wait_for_timeout(800); pg.click('#evaluate')
    pg.wait_for_selector('#runError:not(.hidden)',timeout=30000)
    check("AI down, no saved run: error with retry, nothing presented as a decision", pg.is_visible('#retryBtn') and not pg.is_visible('#results.on'))
    b.close()
print('page errors:', errs); n=sum(R); print(f"{n} passed, {len(R)-n} failed"); sys.exit(0 if n==len(R) and not errs else 1)
