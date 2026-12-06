import os
import subprocess
import sys
import re
from datetime import datetime
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

out=Path(sys.argv[1]).resolve()
out.mkdir(parents=True,exist_ok=True)
repo=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as data, sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH','/usr/bin/chromium'), args=['--no-sandbox'])
    for demo in (False,True):
        env={**os.environ,'DEMO':str(int(demo)),'ADMIN_PASSWORD':'local-fake-value','PORT':'0','DB_PATH':f'{data}/{demo}.sqlite'}
        env.pop('TELEGRAM_BOT_TOKEN',None)
        proc=subprocess.Popen(['node','server.mjs'],cwd=repo,env=env,stdout=subprocess.PIPE,text=True)
        try:
            url='http://127.0.0.1:'+proc.stdout.readline().strip().split()[-1]
            desktop=browser.new_page(viewport={'width':1440,'height':900})
            mobile=browser.new_page(viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
            errors=[]
            for page in [desktop,mobile]:
                page.on('pageerror',lambda error:errors.append(str(error)))
                page.clock.set_fixed_time(datetime.fromisoformat('2026-12-05T17:00:00+00:00'))
                page.goto(url)
            def capture(page,name):
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'),name
                page.screenshot(path=str(out/(name+'.png')))
            def navigate(page, label):
                if not page.evaluate("document.body.classList.contains('mini')"):
                    page.get_by_role('button',name='Открыть меню').click()
                page.get_by_role('button',name=label,exact=True).click()

            def shell_check(page, name):
                opener=page.get_by_role('button',name='Открыть меню')
                opener.focus()
                page.keyboard.press('Enter')
                expect(page.get_by_role('dialog',name='Разделы')).to_be_visible()
                expect(page.locator('#panel [aria-current=page]')).to_have_text('Расписание')
                capture(page,'menu-'+name)
                page.keyboard.press('Escape')
                expect(opener).to_be_focused()
                page.get_by_role('button',name=re.compile('^Уведомления')).click()
                expect(page.get_by_role('dialog',name='Уведомления')).to_be_visible()
                expect(page.get_by_text('Нет новых уведомлений',exact=False)).to_be_visible()
                capture(page,'inbox-empty-'+name)
                page.keyboard.press('Escape')

            if not demo:
                desktop.get_by_label('Пароль').fill(env['ADMIN_PASSWORD'])
                desktop.get_by_role('button',name='Войти').click()
                expect(desktop.get_by_role('heading',name='Подготовьте первое воскресенье')).to_be_visible()
                expect(desktop.get_by_role('button',name='Копировать прошлую неделю')).to_be_disabled()
                capture(desktop,'01-first-sunday-1440')
                desktop.get_by_role('button',name='Создать черновик из шаблона').click()
                expect(desktop.get_by_text('Черновик',exact=True)).to_be_visible()
                navigate(desktop,'Люди')
                desktop.get_by_role('button',name='Добавить первого человека').click()
                desktop.get_by_label('Имя').fill('Север Тестовый')
                desktop.get_by_role('button',name='Сохранить').click()
                expect(desktop.get_by_text('Север Тестовый',exact=True)).to_be_visible()
                capture(desktop,'04-people-1440')
                desktop.get_by_role('button',name='Создать ссылку').click()
                expect(desktop.get_by_label('Одноразовая ссылка на 24 часа')).to_have_value(re.compile(r'https://t.me/brkcrmbot\?start=.{32}'))
                desktop.get_by_role('button',name='Готово').click()
                desktop.get_by_role('button',name='Отозвать ссылку').click()
                expect(desktop.get_by_role('button',name='Отозвать ссылку')).to_have_count(0)
                navigate(desktop,'Календарь')
                expect(desktop.get_by_label('Сетка месяца')).to_be_visible()
                expect(desktop.get_by_text('В этом периоде нет событий.')).to_be_visible()
            else:
                expect(desktop.get_by_text('Без ответственного')).to_be_visible()
                capture(desktop,'02-schedule-1440')
                expect(mobile.get_by_role('heading',name='Закрытие церкви')).to_be_visible()
                assert mobile.locator('.closing').bounding_box()['y'] < mobile.locator('.schedule').bounding_box()['y']
                capture(mobile,'03-schedule-390')
                shell_check(desktop,'1440')
                shell_check(mobile,'390')
                desktop.get_by_role('button',name='Опубликовать',exact=True).click()
                desktop.locator('#dialog').get_by_role('button',name='Опубликовать',exact=True).click()
                expect(desktop.get_by_text('Версия 1',exact=True)).to_be_visible()
                bell=desktop.get_by_role('button',name=re.compile('^Уведомления'))
                bell.click()
                expect(desktop.get_by_role('button',name='Прочитать все')).to_be_visible()
                capture(desktop,'inbox-unread-1440')
                count=int(bell.locator('.counter').text_content())
                desktop.get_by_role('button',name='Прочитать',exact=True).first.click()
                expect(bell.locator('.counter')).to_have_text(str(count-1))
                desktop.get_by_role('button',name='Прочитать все').click()
                expect(bell.locator('.counter')).to_have_count(0)
                desktop.keyboard.press('Escape')
                mobile.goto(url+'/mini')
                mobile.locator('#demo-person').select_option('demo-5')
                closing=mobile.locator('article').filter(has=mobile.get_by_role('heading',name='Обход и закрытие'))
                closing.get_by_role('button',name='Могу помочь').click()
                expect(closing.get_by_role('button',name='Отозвать отклик')).to_be_visible()
                desktop.reload()
                desktop.get_by_role('button',name='Назначить ответственного').click()
                desktop.locator('select[name=people]').select_option('demo-5')
                desktop.get_by_role('button',name='Сохранить').click()
                desktop.get_by_role('button',name='Опубликовать',exact=True).click()
                desktop.locator('#dialog').get_by_role('button',name='Опубликовать',exact=True).click()
                expect(desktop.get_by_text('Версия 2',exact=True)).to_be_visible()
                mobile.reload()
                mobile.locator('#demo-person').select_option('demo-5')
                mobile.get_by_role('button',name='Мои роли').click()
                closing.get_by_role('button',name='Буду',exact=True).click()
                finish=closing.get_by_role('button',name='Завершить обход')
                expect(finish).to_be_disabled()
                for i in range(5):
                    closing.locator('input[type=checkbox]').nth(i).check()
                    expect(closing.locator('input[type=checkbox]').nth(i)).to_be_checked()
                    mobile.wait_for_load_state('networkidle')
                expect(finish).to_be_enabled()
                finish.click()
                expect(closing.get_by_text('Обход завершён',exact=True)).to_be_visible()
                expect(mobile.get_by_role('button',name='Открыть меню')).to_have_count(0)
                capture(mobile,'07-mini-checklist-390')
                for page in [desktop,mobile]:
                    navigate(page,'Календарь')
                    expect(page.get_by_role('heading',name='Календарь',exact=True)).to_be_visible()
                    page.get_by_role('button',name='Вся церковь').click()
                    expect(page.get_by_text('Весь день',exact=False).last).to_be_visible()
                    capture(page,'05-calendar-1440' if page==desktop else '06-calendar-390')
                    page.get_by_role('button',name='Месяц вперёд').click()
                    expect(page.get_by_text('январь 2027 г.',exact=True)).to_be_visible()
                    expect(page.get_by_text('Отменено',exact=True).first if page==desktop else page.locator('.calendar-list').get_by_text('Отменено',exact=True).first).to_be_visible()
                navigate(desktop,'Уведомления')
                expect(desktop.get_by_text('Тестовый журнал',exact=True).first).to_be_visible()
                capture(desktop,'08-notifications-1440')
                desktop.get_by_role('button',name='Профиль').click()
                desktop.get_by_role('button',name='Выйти').click()
                expect(desktop.get_by_role('heading',name='Вход администратора')).to_be_visible()
                expect(desktop.get_by_role('button',name='Профиль')).to_have_count(0)
            assert not errors,errors
            desktop.close()
            mobile.close()
        finally:
            proc.terminate()
            proc.wait()
print('Chromium 1440×900 и 390×844: чистая БД, расписание, люди, приглашения, календарь, Mini App и журнал.')
