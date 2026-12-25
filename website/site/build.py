import json
from i18n import S, LANGS

GH = "https://github.com/coldfox-browser/cold-fox"
DC = "https://dsc.gg/vexocode"

CSS = """
*{box-sizing:border-box;margin:0}html{scroll-behavior:smooth}
body{background:#0B1B33;color:#E0F2FE;font:16px/1.6 Inter,system-ui,sans-serif}
h1,h2,h3,.logo{font-family:'Space Grotesk',Inter,sans-serif,system-ui,sans-serif;line-height:1.1}
a{color:inherit;text-decoration:none}
.wrap{max-width:1100px;margin:0 auto;padding:0 24px}
nav{position:sticky;top:0;z-index:5;background:rgba(11,27,51,.86);backdrop-filter:blur(10px);border-bottom:1px solid #1d3a63}
nav .wrap{display:flex;gap:20px;align-items:center;height:64px}
nav .logo{display:flex;gap:10px;align-items:center;font-weight:700;font-size:20px;color:#fff;margin-right:auto}
nav .logo img{width:34px;height:34px}
nav a.l{color:#9FB6CC;font-size:15px}nav a.l:hover,nav a.on{color:#7DD3FC}
.btn{display:inline-block;background:#7DD3FC;color:#0B1B33;font-weight:700;padding:12px 22px;border-radius:12px;font-size:16px;border:2px solid #7DD3FC}
.btn:hover{background:#A5E1FD}.btn.ghost{background:none;color:#7DD3FC}.btn.ghost:hover{background:rgba(125,211,252,.12)}
select.lang{background:#12294A;color:#E0F2FE;border:1px solid #2E75B6;border-radius:10px;padding:7px 10px;font:inherit;font-size:14px}
.hero{display:grid;grid-template-columns:1fr 1.3fr;gap:40px;align-items:center;padding:72px 0 48px}
.hero img.fox{width:100%;max-width:340px;justify-self:center;filter:drop-shadow(0 20px 50px rgba(125,211,252,.28))}
.hero h1{font-size:58px;color:#fff;margin-bottom:16px}.hero p{color:#9FB6CC;font-size:19px;margin-bottom:26px}
.tag{display:inline-block;background:#12294A;border-radius:10px;padding:3px 12px;font-size:14px;color:#7DD3FC;margin-bottom:16px}
section{padding:36px 0}h2{font-size:34px;color:#fff;margin-bottom:18px}h3{font-size:22px;color:#fff;margin:22px 0 6px}
.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.step{background:#12294A;border-radius:18px;padding:24px}.step i{font:700 40px 'Space Grotesk',Inter,sans-serif;color:#7DD3FC;font-style:normal;display:block}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:16px}
.card{border-radius:18px;padding:22px;color:#0B1B33;min-height:140px;display:block}.card b{font:700 22px 'Space Grotesk',Inter,sans-serif;display:block;margin-bottom:6px}
.c1{background:#7DD3FC}.c2{background:#E0F2FE}.c3{background:#9FB6CC}.c4{background:#2E75B6;color:#fff}
.shots{display:grid;grid-template-columns:repeat(3,1fr);gap:14px}.shots img,.gal img{width:100%;border-radius:14px;border:1px solid #1d3a63;display:block}
.gal{display:grid;grid-template-columns:repeat(2,1fr);gap:22px}.gal figure{margin:0}.gal figcaption{color:#9FB6CC;margin-top:8px}
.band{background:#12294A;border-radius:22px;padding:30px;display:grid;grid-template-columns:1.4fr 1fr;gap:20px;align-items:center}
.page h1{font-size:48px;color:#fff;margin:56px 0 12px}.page p,.page li{color:#cfe6f7;margin-bottom:12px;max-width:760px}.page ul{padding-left:22px}
.page table{border-collapse:collapse;margin:16px 0;width:100%;max-width:820px}.page td,.page th{white-space:nowrap;border-bottom:1px solid #1d3a63;padding:10px 12px;text-align:left}.page th{color:#7DD3FC;font-family:'Space Grotesk',Inter,sans-serif}
.bars{display:grid;gap:8px;max-width:820px;margin:12px 0 24px}.bar{display:grid;grid-template-columns:170px 1fr 80px;gap:12px;align-items:center;font-size:15px}.bar .bt{background:#12294A;border-radius:8px;height:18px;overflow:hidden}.bar .bt i{display:block;height:100%;background:#9FB6CC;border-radius:8px}.bar.me .bt i{background:#7DD3FC}.bar.me{color:#7DD3FC;font-weight:700}.bar b{text-align:right}.page tr.me td{color:#7DD3FC;font-weight:700}.note{background:#12294A;border-left:4px solid #7DD3FC;border-radius:10px;padding:12px 16px;color:#9FB6CC;margin:14px 0;max-width:760px}
.langgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-top:18px}.langgrid a{background:#12294A;border-radius:16px;padding:22px;font:600 20px 'Space Grotesk',Inter,sans-serif}.langgrid a:hover,.langgrid a.cur{outline:2px solid #7DD3FC}
footer{margin-top:60px;border-top:1px solid #1d3a63;background:#0a1830}
.fcols{display:grid;grid-template-columns:1.4fr repeat(4,1fr);gap:24px;padding:36px 0;font-size:14px;color:#9FB6CC}
.fcols b{display:block;color:#fff;margin-bottom:10px;font-family:'Space Grotesk',Inter,sans-serif;font-size:16px}.fcols a{display:block;margin:6px 0}.fcols a:hover{color:#7DD3FC}
.fbot{border-top:1px solid #1d3a63;padding:16px 0;font-size:13px;color:#9FB6CC;display:flex;gap:18px;flex-wrap:wrap}
.thanks{text-align:center;padding:70px 0}.thanks img{width:140px}.thanks h1{font-size:54px;color:#fff;margin:18px 0 10px}
[data-b]{display:none}body[data-body=en] [data-b=en],body[data-body=pl] [data-b=pl]{display:block}
span[data-b],h1 span[data-b]{display:none}body[data-body=en] span[data-b=en],body[data-body=pl] span[data-b=pl]{display:inline}
@media(max-width:860px){.hero,.band{grid-template-columns:1fr}.hero h1{font-size:42px}.steps,.cards,.shots,.gal,.langgrid,.fcols{grid-template-columns:1fr 1fr}nav a.l{display:none}}
@media(max-width:520px){.steps,.cards,.shots,.gal,.langgrid,.fcols{grid-template-columns:1fr}}
"""

JS = """
const S=%s;const LANGS=%s;
let lang=new URLSearchParams(location.search).get('lang')||localStorage.getItem('cf-lang')||((navigator.language||'en').slice(0,2));
if(!LANGS.some(l=>l[0]===lang))lang='en';
function apply(){document.documentElement.lang=lang;document.body.dataset.body=lang==='pl'?'pl':'en';
document.querySelectorAll('[data-i]').forEach(e=>{const t=S[e.dataset.i];if(t)e.textContent=t[lang]||t.en});
const n=document.getElementById('bodynote');if(n){const t=S.body_note[lang];n.textContent=t;n.style.display=t?'block':'none'}
const sel=document.getElementById('lang');if(sel)sel.value=lang;
document.querySelectorAll('.langgrid a').forEach(a=>a.classList.toggle('cur',a.dataset.l===lang));}
function setLang(l){lang=l;localStorage.setItem('cf-lang',l);apply()}
document.addEventListener('DOMContentLoaded',()=>{const s=document.getElementById('lang');s.innerHTML=LANGS.map(l=>'<option value="'+l[0]+'">'+l[1]+'</option>').join('');s.onchange=()=>setLang(s.value);
document.querySelectorAll('.langgrid a').forEach(a=>a.onclick=e=>{e.preventDefault();setLang(a.dataset.l)});apply()});
""" % (json.dumps(S, ensure_ascii=False), json.dumps(LANGS, ensure_ascii=False))


def i(k):
    return f'<span data-i="{k}">{S[k]["en"]}</span>'


def nav(cur):
    items = [("about.html", "nav_about"), ("features.html", "nav_features"), ("gallery.html", "nav_gallery"),
             ("compare.html", "nav_compare"), ("help.html", "nav_help")]
    links = "".join(f'<a class="l{" on" if h == cur else ""}" href="{h}">{i(k)}</a>' for h, k in items)
    return (f'<nav><div class="wrap"><a class="logo" href="index.html"><img src="img/logo.svg" alt="">Cold Fox</a>{links}'
            f'<select id="lang" class="lang" aria-label="Language"></select><a class="btn" href="download.html">{i("download")}</a></div></nav>')


def foot():
    return f'''<footer><div class="wrap"><div class="fcols"><div><b style="font-size:20px">Cold Fox</b>Leave tracks in snow, not on the web.<br><br><span class="tag">Cold Fox × Vexocode</span></div>
<div><b>{i("f_browser")}</b><a href="about.html">{i("nav_about")}</a><a href="features.html">{i("nav_features")}</a><a href="gallery.html">{i("nav_gallery")}</a><a href="compare.html">{i("nav_compare")}</a><a href="download.html">{i("download")}</a></div>
<div><b>{i("f_help")}</b><a href="help.html">{i("n_faq")}</a><a href="roadmap.html">{i("n_road")}</a><a href="privacy.html">{i("n_priv")}</a></div>
<div><b>{i("f_project")}</b><a href="{GH}">{i("n_open")}</a><a href="support.html">{i("n_support")}</a><a href="{GH}/issues">{i("n_bug")}</a><a href="licenses.html">{i("n_lic")}</a></div>
<div><b>{i("f_community")}</b><a href="{GH}">GitHub Cold Fox</a><a href="https://github.com/vexocode">{i("n_gh_vexo")}</a><a href="{DC}">{i("n_discord")}: dsc.gg/vexocode</a><a href="languages.html">{i("n_langs")}</a></div></div>
<div class="fbot"><span>© Cold Fox × Vexocode</span><a href="licenses.html">MPL 2.0</a><a href="licenses.html">{i("n_lic")}</a><a href="privacy.html">{i("n_priv")}</a><span>{i("vexo_t")}</span><a href="languages.html">EN · PL · DE · FR · ES · IT · UK · CS</a></div></div></footer>'''


def page(fn, title, body, cur=""):
    html = (f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<title>{title} · Cold Fox</title><meta name="description" content="Cold Fox: a fast, low-memory browser on the Gecko engine. Leave tracks in snow, not on the web.">'
            f'<link rel="icon" href="img/logo.svg"><link rel="preconnect" href="https://fonts.googleapis.com">'
            f'<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600&family=Space+Grotesk:wght@500;700&display=swap" rel="stylesheet">'
            f'<style>{CSS}</style></head><body data-body="en">{nav(cur)}{body}{foot()}<script>{JS}</script></body></html>')
    open(fn, "w", encoding="utf-8", newline="\n").write(html)


def sub(title_en, title_pl, en, pl):
    return (f'<div class="wrap page"><h1><span data-b="en">{title_en}</span><span data-b="pl">{title_pl}</span></h1>'
            f'<div id="bodynote" class="note" style="display:none"></div><div data-b="en">{en}</div><div data-b="pl">{pl}</div></div>')


page("index.html", "Cold Fox", f'''<div class="wrap"><div class="hero"><img class="fox" src="img/logo.svg" alt="Cold Fox logo"><div><span class="tag">Cold Fox × Vexocode</span><h1>{i("hero_title")}</h1><p>{i("hero_text")}</p><a class="btn" href="download.html">{i("download")}</a> <a class="btn ghost" href="about.html">{i("how")}</a> <a class="tag" style="margin-left:8px" href="{GH}">Open source ↗ GitHub</a></div></div>
<section><div class="steps"><div class="step"><i>1</i>{i("step1")}</div><div class="step"><i>2</i>{i("step2")}</div><div class="step"><i>3</i>{i("step3")}</div></div></section>
<section><div class="cards"><div class="card c1"><b>{i("c_mem")}</b>{i("c_mem_t")}</div><div class="card c2"><b>{i("c_priv")}</b>{i("c_priv_t")}</div><div class="card c3"><b>{i("c_look")}</b>{i("c_look_t")}</div><div class="card c4"><b>{i("c_ext")}</b>{i("c_ext_t")}</div></div></section>
<section><h2>{i("gallery_t")}</h2><div class="shots"><img src="img/browser-dark.png" alt="Cold Fox dark theme"><img src="img/browser-light.png" alt="Cold Fox light theme"><img src="img/setup-extensions.png" alt="Cold Fox extension settings"></div><p style="margin-top:16px"><a class="btn ghost" href="gallery.html">{i("see_gallery")}</a></p></section>
<section><div class="band"><div><h2>{i("vexo")}</h2><p style="color:#9FB6CC">{i("vexo_t")}</p></div><div style="text-align:right"><a class="btn ghost" href="{DC}">Discord · dsc.gg/vexocode</a></div></div></section></div>''', "index.html")

page("about.html", "About", sub("About Cold Fox", "O przeglądarce", f"""
<p>Cold Fox is a desktop browser built on <b>Gecko</b>, the engine behind Firefox. The window, tabs, address bar, start page, settings, setup wizard and installer are our own code, written from scratch; nothing from Firefox's browser interface is used. A few parts come with the engine, such as the print preview, the reader view controls and the picture-in-picture player, and those are in English only.</p>
<p>The goal is simple: be fast, use little memory and leave no tracks. Tabs you do not use can fall asleep if you turn that on, ads and trackers are blocked by default, and the default search is DuckDuckGo. There is no telemetry.</p>
<h3>Cold Fox × Vexocode</h3><p>Cold Fox is a hobby project made together with Vexocode. There is no company behind it and nobody earns money on it.</p>
<h3>Open source</h3><p>The code is open under MPL 2.0: <a class="tag" href="{GH}">github.com/coldfox-browser/cold-fox</a>. Windows comes first; Linux and macOS are planned.</p>""", f"""
<p>Cold Fox to przeglądarka na komputer zbudowana na <b>Gecko</b>, silniku Firefoksa. Okno, karty, pasek adresu, strona startowa, ustawienia, kreator i instalator to nasz własny kod napisany od zera; nic z interfejsu przeglądarki Firefox nie jest używane. Kilka części pochodzi z silnika, np. podgląd wydruku, przyciski trybu czytania i odtwarzacz „obraz w obrazie”, i te są tylko po angielsku.</p>
<p>Cel jest prosty: ma być szybka, zużywać mało pamięci i nie zostawiać śladów. Nieużywane karty mogą zasypiać, jeśli to włączysz, reklamy i śledzenie są domyślnie blokowane, a domyślną wyszukiwarką jest DuckDuckGo. Nie ma telemetrii.</p>
<h3>Cold Fox × Vexocode</h3><p>Cold Fox to projekt hobbystyczny, robiony razem z Vexocode. Nie stoi za nim żadna firma i nikt na nim nie zarabia.</p>
<h3>Open source</h3><p>Kod jest otwarty na licencji MPL 2.0: <a class="tag" href="{GH}">github.com/coldfox-browser/cold-fox</a>. Najpierw Windows, Linux i macOS są w planach.</p>"""), "about.html")

page("features.html", "Features", sub("Features", "Funkcje", """
<h3>Tabs</h3><p>Vertical on the left, or a strip on top. Drag to reorder, pin the ones you always want, mute the one that makes noise, reopen what you closed. A page with unsaved changes asks before it closes.</p>
<h3>Sleeping tabs</h3><p>Off unless you turn it on. Tabs you do not use go to sleep and free their memory; a click wakes them where you left off. A tab that plays sound or video, is pinned or holds text you typed does not fall asleep by itself.</p>
<h3>Private windows</h3><p>Ctrl+Shift+P. No history, and cookies and cache are dropped when the last private window closes. Files you download stay on your disk.</p>
<h3>Padlock and permissions</h3><p>A padlock by the address shows who the certificate belongs to. A site with a bad certificate is not opened. Location, camera, microphone and notifications are asked for first, and you can take a remembered answer back in Settings.</p>
<h3>Ad and tracker blocking</h3><p>Built in, on by default, no extension needed. Ads on a page are hidden, trackers are blocked, and pop-ups a page opens by itself are stopped.</p>
<h3>Reader view</h3><p>Press F9 on an article for clean text, with your font, size and light or dark colours.</p>
<h3>Bookmarks and forms</h3><p>Bookmarks in folders, reordered by dragging. Cold Fox offers to save passwords and lists saved logins and earlier entries under form fields.</p>
<h3>Everyday tools</h3><p>Right-click menu, find in page, zoom, full screen video, downloads, save page (Ctrl+S) and print to a PDF file (Ctrl+P).</p>
<h3>Extensions</h3><p>Install Firefox extensions straight from addons.mozilla.org; only signed ones are accepted. Each one gets a memory limit. One that has a toolbar button shows it next to the puzzle button, popup included, and extension sidebars work too. Extensions are updated once a day; an update that asks for more permissions waits until you accept it in Settings. Some need features Cold Fox does not provide yet, such as bookmarks, history or their own new tab page, and only partly work.</p>
<h3>Import</h3><p>Bring bookmarks and history from about 30 browsers. From Firefox-based browsers the sign-in cookies are copied too, so you stay signed in. Saved passwords are not copied from other browsers: export them there to a CSV file and import it in Settings.</p>
<h3>Looks</h3><p>Dark, light and a Liquid glass theme in Apple style, or Auto, which follows Windows. A start page with clock, search, quick links, calendar, weather and notes.</p>
<h3>AI agent link</h3><p>Connect an agent such as Claude so it can read the pages you have open. It can only look, it cannot click or type, the link takes connections from your computer only and it is off until you turn it on. It never sees private windows. What the agent does with the pages it reads is up to that agent.</p>
<h3>Settings</h3><p>A real settings page with categories and search, plus a short setup on first launch. The interface is in English or Polish: it follows Windows, or the language you choose.</p>""", """
<h3>Karty</h3><p>Pionowo po lewej albo pasek na górze. Przeciągaj, żeby zmienić kolejność, przypinaj te, które mają być zawsze, wyciszaj tę, która hałasuje, przywracaj zamknięte. Strona z niezapisanymi zmianami pyta przed zamknięciem.</p>
<h3>Usypiające karty</h3><p>Wyłączone, dopóki ich nie włączysz. Nieużywane karty zasypiają i oddają pamięć; kliknięcie budzi je tam, gdzie były. Karta, która gra dźwięk lub wideo, jest przypięta albo ma wpisany przez Ciebie tekst, sama nie zasypia.</p>
<h3>Okna prywatne</h3><p>Ctrl+Shift+P. Bez historii, a ciasteczka i pamięć podręczna znikają po zamknięciu ostatniego okna prywatnego. Pobrane pliki zostają na dysku.</p>
<h3>Kłódka i uprawnienia</h3><p>Kłódka przy adresie pokazuje, dla kogo jest certyfikat. Strona ze złym certyfikatem się nie otwiera. O lokalizację, kamerę, mikrofon i powiadomienia przeglądarka najpierw pyta, a zapamiętaną odpowiedź można cofnąć w Ustawieniach.</p>
<h3>Blokada reklam i śledzenia</h3><p>Wbudowana, domyślnie włączona, bez rozszerzenia. Reklamy na stronach są ukrywane, śledzenie blokowane, a okna wyskakujące same z siebie zatrzymywane.</p>
<h3>Tryb czytania</h3><p>Naciśnij F9 na artykule, żeby zostawić sam tekst, z wybraną czcionką, rozmiarem i jasnymi lub ciemnymi kolorami.</p>
<h3>Zakładki i formularze</h3><p>Zakładki w folderach, kolejność zmieniana przeciąganiem. Cold Fox proponuje zapisanie haseł i pokazuje pod polami zapisane logowania oraz wcześniejsze wpisy.</p>
<h3>Na co dzień</h3><p>Menu pod prawym przyciskiem, szukanie na stronie, powiększenie, wideo na pełnym ekranie, pobieranie, zapis strony (Ctrl+S) i drukowanie do pliku PDF (Ctrl+P).</p>
<h3>Rozszerzenia</h3><p>Instaluj rozszerzenia Firefoksa prosto z addons.mozilla.org; przyjmowane są tylko podpisane. Każde ma limit pamięci. Jeśli ma przycisk na pasek, pojawia się on obok puzzla, razem z okienkiem; panele boczne rozszerzeń też działają. Rozszerzenia aktualizują się raz dziennie, a aktualizacja, która chce nowych uprawnień, czeka na zgodę w Ustawieniach. Część wymaga funkcji, których Cold Fox jeszcze nie ma (np. zakładek, historii lub własnej strony nowej karty), i działa tylko częściowo.</p>
<h3>Import</h3><p>Przenieś zakładki i historię z około 30 przeglądarek. Z tych opartych na Firefoksie kopiują się też ciasteczka logowania, więc nie trzeba się logować od nowa. Zapisane hasła nie są kopiowane z innych przeglądarek: wyeksportuj je tam do pliku CSV i zaimportuj go w Ustawieniach.</p>
<h3>Wygląd</h3><p>Ciemny, jasny i motyw Płynne szkło w stylu Apple albo Automatyczny, który idzie za Windows. Strona startowa z zegarem, wyszukiwarką, skrótami, kalendarzem, pogodą i notatkami.</p>
<h3>Łącze z agentem AI</h3><p>Podłącz agenta, na przykład Claude, żeby mógł czytać otwarte strony. Może tylko patrzeć, nie klika ani nie pisze. Łącze przyjmuje połączenia tylko z Twojego komputera i jest wyłączone, dopóki go nie włączysz. Agent nie widzi okien prywatnych. Co robi z przeczytanymi stronami, zależy od niego.</p>
<h3>Ustawienia</h3><p>Prawdziwa strona ustawień z kategoriami i wyszukiwarką oraz krótki kreator przy pierwszym uruchomieniu. Interfejs jest po angielsku albo po polsku: zgodnie z Windows lub wybranym językiem.</p>"""), "features.html")

page("gallery.html", "Gallery", '''<div class="wrap page"><h1><span data-b="en">Gallery</span><span data-b="pl">Galeria</span></h1><div class="gal">
<figure><img src="img/browser-dark.png" alt="Dark theme"><figcaption><span data-b="en">Dark theme with the start page</span><span data-b="pl">Ciemny motyw i strona startowa</span></figcaption></figure>
<figure><img src="img/browser-light.png" alt="Light theme"><figcaption><span data-b="en">Light theme</span><span data-b="pl">Jasny motyw</span></figcaption></figure>
<figure><img src="img/setup-extensions.png" alt="Settings: extensions"><figcaption><span data-b="en">Settings: extensions and their memory limit</span><span data-b="pl">Ustawienia: rozszerzenia i limit pamięci</span></figcaption></figure></div>
<div class="note"><span data-b="en">These screenshots were taken before version 0.2.0, so some texts in them are out of date. The weather card, for one: open-meteo.com gets the city name you type and then the coordinates of that city, not the name only.</span><span data-b="pl">Te zrzuty powstały przed wersją 0.2.0, więc część napisów na nich jest nieaktualna. Na przykład karta pogody: open-meteo.com dostaje nie tylko wpisaną nazwę miasta, ale potem także jego współrzędne.</span></div></div>''', "gallery.html")

import os
SUMMARY = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "summary.json"), encoding="utf-8"))


def bars(key, label_en, label_pl, unit="MB"):
    mx = max(r[key] for r in SUMMARY)
    rows = "".join(
        f'<div class="bar{" me" if r["name"] == "Cold Fox" else ""}"><span class="bn">{r["name"]}</span><span class="bt"><i style="width:{max(2, round(100 * r[key] / mx))}%"></i></span><b>{r[key]} {unit}</b></div>'
        for r in sorted(SUMMARY, key=lambda r: r[key]))
    return rows


def table():
    head = "<tr><th>Browser</th><th>Version</th><th>Empty start page</th><th>20 tabs</th><th>Window minimized</th><th>CPU, 20 tabs</th></tr>"
    body = "".join(
        f'<tr{" class=me" if r["name"] == "Cold Fox" else ""}><td>{r["name"]}</td><td>{r.get("version") or "19 Dec build"}</td><td>{r["idle"]} MB</td><td>{r["tabs"]} MB</td><td>{r["after"]} MB</td><td>{r["tabs_cpu"]}%</td></tr>'
        for r in sorted(SUMMARY, key=lambda r: r["tabs"]))
    return "<table>" + head + body + "</table>"


def head_pl(t):
    return (t.replace("Browser", "Przeglądarka").replace("Version", "Wersja").replace("Empty start page", "Pusta strona startowa")
            .replace("20 tabs", "20 kart").replace("Window minimized", "Okno zminimalizowane").replace("CPU, 20 kart", "Procesor, 20 kart")
            .replace("19 Dec build", "wersja z 19.12"))


EN_INTRO = """<div class="note"><b>Measured on 19 December 2026</b>, on an earlier Cold Fox build with tab sleeping on. Today sleeping is off by default and every site gets its own process, so default settings use more memory than shown here. It has not been measured again.</div><p>We opened the same 20 real websites in 12 browsers, one browser at a time, each with a fresh empty profile and its own visible window, on the same Windows 11 computer. We measured the private memory of all processes of the browser. Numbers are megabytes, measured 60 seconds after opening the tabs, and again 25 seconds after minimizing the window. Test computer: Intel Core i7-14700F (20 cores, 28 threads), 32 GB RAM, NVIDIA GeForce RTX 4060, Windows 11. CPU percentages are a share of <b>one core</b> of this processor, so 20% means a fifth of one core, not of the whole processor. On a slower processor the same work takes a bigger share. Your results will vary with sites and machine.</p>"""
PL_INTRO = """<div class="note"><b>Pomiar z 19 grudnia 2026</b>, na starszej wersji Cold Fox z włączonym usypianiem kart. Dziś usypianie jest domyślnie wyłączone, a każda witryna ma własny proces, więc przy domyślnych ustawieniach zużycie pamięci jest większe niż tutaj. Od tamtej pory nie mierzyliśmy ponownie.</div><p>Otworzyliśmy te same 20 prawdziwych stron w 12 przeglądarkach, jedna po drugiej, każda z nowym pustym profilem i widocznym oknem, na tym samym komputerze z Windows 11. Mierzyliśmy pamięć prywatną wszystkich procesów przeglądarki. Liczby są w megabajtach, zmierzone 60 sekund po otwarciu kart i jeszcze raz 25 sekund po zminimalizowaniu okna. Komputer testowy: Intel Core i7-14700F (20 rdzeni, 28 wątków), 32 GB RAM, NVIDIA GeForce RTX 4060, Windows 11. Procenty procesora to ułamek <b>jednego rdzenia</b> tego procesora, więc 20% to jedna piąta jednego rdzenia, a nie całego procesora. Na wolniejszym procesorze ta sama praca zajmie większy ułamek. U Ciebie wyniki będą inne, zależnie od stron i komputera.</p>"""
EN_NOTES = """<h3>Read this before you compare</h3><ul>
<li><b>Cold Fox had tabs asleep in this test.</b> The measured build kept at most 3 tabs awake and freed the rest, which is why 20 tabs fit in under 500 MB. A sleeping tab reloads when you click it. The other browsers ran with their default settings. Sleeping is now something you turn on yourself.</li>
<li><b>Cold Fox blocks ads and trackers by default.</b> Pages that load fewer ads use less memory. The other browsers ran with their default settings and no extensions.</li>
<li><b>An empty start page is not our win.</b> Ungoogled Chromium and Brave start lighter than Cold Fox (119 and 171 MB against 185 MB). Cold Fox draws its whole interface with web technology on the Gecko engine, so its main process has a bigger base cost.</li>
<li>One run per browser, so small differences are noise. Memory counts the whole browser, including helper processes.</li></ul>"""
PL_NOTES = """<h3>Przeczytaj, zanim porównasz</h3><ul>
<li><b>W tym teście Cold Fox miał uśpione karty.</b> Mierzona wersja trzymała aktywne najwyżej 3 karty, a resztę zwalniała, dlatego 20 kart zmieściło się poniżej 500 MB. Uśpiona karta wczytuje się ponownie po kliknięciu. Pozostałe przeglądarki działały z ustawieniami domyślnymi. Teraz usypianie włącza się samodzielnie.</li>
<li><b>Cold Fox domyślnie blokuje reklamy i śledzenie.</b> Strony z mniejszą liczbą reklam zużywają mniej pamięci. Pozostałe przeglądarki działały z ustawieniami domyślnymi i bez rozszerzeń.</li>
<li><b>Pusta strona startowa to nie nasza wygrana.</b> Ungoogled Chromium i Brave startują lżej niż Cold Fox (119 i 171 MB wobec 185 MB). Cold Fox rysuje cały interfejs technologiami webowymi na silniku Gecko, więc jego główny proces ma większy koszt podstawowy.</li>
<li>Jedno uruchomienie na przeglądarkę, więc małe różnice to szum. Pamięć obejmuje całą przeglądarkę, także procesy pomocnicze.</li></ul>"""

CMP = (lambda en_title, pl_title, intro_en, intro_pl:
       f'<div class="wrap page"><h1><span data-b="en">{en_title}</span><span data-b="pl">{pl_title}</span></h1><div id="bodynote" class="note" style="display:none"></div>'
       f'<div data-b="en">{intro_en}<h3>20 tabs, memory in use</h3><div class="bars">{bars("tabs", "", "")}</div><h3>CPU use with 20 tabs</h3><p>Share of one core of an Intel Core i7-14700F used by the whole browser, averaged over several seconds after the tabs finished loading. Lower is better.</p><div class="bars">{bars("tabs_cpu", "", "", "%")}</div><h3>All numbers</h3>{table()}{EN_NOTES}</div>'
       f'<div data-b="pl">{intro_pl}<h3>20 kart, zajęta pamięć</h3><div class="bars">{bars("tabs", "", "")}</div><h3>Zużycie procesora przy 20 kartach</h3><p>Ułamek jednego rdzenia procesora Intel Core i7-14700F zajmowany przez całą przeglądarkę, uśredniony z kilku sekund po wczytaniu kart. Im mniej, tym lepiej.</p><div class="bars">{bars("tabs_cpu", "", "", "%")}</div><h3>Wszystkie liczby</h3>{head_pl(table())}{PL_NOTES}</div></div>')("Numbers", "Pomiary", EN_INTRO, PL_INTRO)
page("compare.html", "Numbers", CMP, "compare.html")

page("download.html", "Download", sub("Download Cold Fox", "Pobierz Cold Fox", f"""
<p><a class="btn" href="{GH}/releases/latest">Download for Windows</a></p>
<p>Windows 10 or 11, 64-bit. The installer needs no administrator rights and sets up Cold Fox for your user. A short setup runs on first launch: language, look, search engine, sleeping tabs and import.</p>
<div class="note">Cold Fox does not update itself yet. When a newer version is out, Settings > About Cold Fox shows a button (the check can be turned off): download the new installer and run it over the old one. Extensions do update themselves. Linux and macOS are planned. Installers are published on the GitHub releases page.</div>""", f"""
<p><a class="btn" href="{GH}/releases/latest">Pobierz dla Windows</a></p>
<p>Windows 10 lub 11, 64-bit. Instalator nie wymaga praw administratora i instaluje Cold Fox dla Twojego użytkownika. Przy pierwszym uruchomieniu działa krótki kreator: język, wygląd, wyszukiwarka, usypianie kart i import.</p>
<div class="note">Cold Fox nie aktualizuje się jeszcze sam. Gdy wyjdzie nowsza wersja, w Ustawienia > O programie pojawia się przycisk (sprawdzanie można wyłączyć): pobierz nowy instalator i uruchom go na starą wersję. Rozszerzenia aktualizują się same. Linux i macOS są w planach. Instalatory publikujemy na stronie wydań na GitHubie.</div>"""), "download.html")

page("help.html", "Help", sub("Help and FAQ", "Pomoc i FAQ", """
<h3>How do I install it?</h3><p>Run the installer, pick a folder (or keep the default) and press Install. Cold Fox opens a short setup.</p>
<h3>How do I move my bookmarks?</h3><p>Settings, Import &amp; data. Cold Fox lists the browsers it finds; press Import next to one. It brings bookmarks, history and, from Firefox-based browsers, the sign-in cookies, so you stay signed in. Saved passwords are not copied.</p>
<h3>How do I add an extension?</h3><p>Click the puzzle button in the toolbar, then Add extensions. On addons.mozilla.org press Add to Firefox. If the extension has a toolbar button, it appears next to the puzzle.</p>
<h3>How do I open a private window?</h3><p>Ctrl+Shift+P, or right-click a tab.</p>
<h3>How do I update?</h3><p>When a newer version is out, Settings > About Cold Fox shows a button that opens the release page. Download the new installer and run it over the old one; your data stays. Cold Fox does not update itself yet.</p>
<h3>Which languages does it speak?</h3><p>English and Polish. It follows the Windows display language (English if that is neither), and you can change it in Settings, General. A few parts drawn by the engine, such as the print preview, are in English only.</p>
<h3>Does it warn about phishing sites?</h3><p>Not yet, unless it was built with a Google Safe Browsing key. Check the address and the padlock before you type a password.</p>
<h3>YouTube or a site looks wrong.</h3><p>Please open an issue on GitHub with the address and what you see.</p>
<h3>Can I make it my default browser?</h3><p>Yes, in Settings, General.</p>""", """
<h3>Jak to zainstalować?</h3><p>Uruchom instalator, wybierz folder (albo zostaw domyślny) i kliknij Zainstaluj. Cold Fox otworzy krótki kreator.</p>
<h3>Jak przenieść zakładki?</h3><p>Ustawienia, Import i dane. Cold Fox pokazuje znalezione przeglądarki; kliknij Importuj przy wybranej. Przenosi zakładki, historię, a z przeglądarek opartych na Firefoksie także ciasteczka logowania, więc nie trzeba się logować od nowa. Zapisane hasła nie są kopiowane.</p>
<h3>Jak dodać rozszerzenie?</h3><p>Kliknij przycisk puzzla na pasku, potem Dodaj rozszerzenia. Na addons.mozilla.org kliknij Add to Firefox. Jeśli rozszerzenie ma przycisk na pasek, pojawi się on obok puzzla.</p>
<h3>Jak otworzyć okno prywatne?</h3><p>Ctrl+Shift+P albo prawy przycisk na karcie.</p>
<h3>Jak zaktualizować?</h3><p>Gdy wyjdzie nowsza wersja, w Ustawienia > O programie pojawia się przycisk otwierający stronę wydania. Pobierz nowy instalator i uruchom go na starą wersję; dane zostają. Cold Fox jeszcze nie aktualizuje się sam.</p>
<h3>W jakich językach działa?</h3><p>Po angielsku i po polsku. Język bierze z Windows (gdy to żaden z nich, jest angielski), a zmienić go można w Ustawienia, Ogólne. Kilka części rysowanych przez silnik, np. podgląd wydruku, jest tylko po angielsku.</p>
<h3>Czy ostrzega przed phishingiem?</h3><p>Jeszcze nie, chyba że został zbudowany z kluczem Google Safe Browsing. Zanim wpiszesz hasło, sprawdź adres i kłódkę.</p>
<h3>YouTube albo strona wygląda źle.</h3><p>Zgłoś to na GitHubie z adresem strony i opisem tego, co widzisz.</p>
<h3>Czy mogę ustawić ją jako domyślną?</h3><p>Tak, w Ustawieniach, Ogólne.</p>"""), "help.html")

page("roadmap.html", "Roadmap", sub("Roadmap", "Mapa drogowa", """
<h3>Done</h3><ul><li>Own interface on Gecko, own installer</li><li>Tab dragging, pinning and muting, optional sleeping tabs</li><li>Private windows, padlock, site permissions, ad and pop-up blocking</li><li>Reader view, screenshots, save page, printing with a preview, downloads</li><li>Password manager, form suggestions, bookmark folders, import from about 30 browsers</li><li>Themes (dark, light, Liquid glass), start page, Settings</li><li>Extensions with toolbar buttons, popups, sidebars and daily updates; AI agent link</li><li>Interface in English and Polish</li><li>Notice when a newer version is out</li></ul>
<h3>Planned</h3><ul><li>One-click update</li><li>Phishing and malware warnings</li><li>Full developer tools</li><li>More languages in the browser</li><li>Linux and macOS</li></ul>""", """
<h3>Gotowe</h3><ul><li>Własny interfejs na Gecko i własny instalator</li><li>Przeciąganie, przypinanie i wyciszanie kart, opcjonalne usypianie</li><li>Okna prywatne, kłódka, uprawnienia stron, blokada reklam i wyskakujących okien</li><li>Tryb czytania, zrzuty ekranu, zapis strony, drukowanie z podglądem, pobieranie</li><li>Menedżer haseł, podpowiedzi w formularzach, foldery zakładek, import z około 30 przeglądarek</li><li>Motywy (ciemny, jasny, płynne szkło), strona startowa, Ustawienia</li><li>Rozszerzenia z przyciskami na pasku, okienkami, panelami bocznymi i codziennymi aktualizacjami; łącze z agentem AI</li><li>Interfejs po angielsku i po polsku</li><li>Informacja o nowej wersji</li></ul>
<h3>Planowane</h3><ul><li>Aktualizacja jednym kliknięciem</li><li>Ostrzeżenia przed phishingiem i złośliwym oprogramowaniem</li><li>Pełne narzędzia deweloperskie</li><li>Więcej języków w przeglądarce</li><li>Linux i macOS</li></ul>"""), "roadmap.html")

page("support.html", "Support", sub("Support and contributing", "Wsparcie i współpraca", f"""
<p>Cold Fox is free and always will be. We do not take donations. The best ways to help cost nothing:</p>
<ul><li><b>Report bugs</b> on <a class="tag" href="{GH}/issues">GitHub issues</a>.</li><li><b>Translate</b> the browser and this website into your language.</li><li><b>Write code</b>: pull requests are welcome.</li><li><b>Talk to us</b> on the <a class="tag" href="{DC}">Vexocode Discord</a>.</li></ul>""", f"""
<p>Cold Fox jest darmowy i taki zostanie. Nie przyjmujemy wpłat. Najlepsze sposoby pomocy nic nie kosztują:</p>
<ul><li><b>Zgłaszaj błędy</b> na <a class="tag" href="{GH}/issues">GitHubie</a>.</li><li><b>Tłumacz</b> przeglądarkę i tę stronę na swój język.</li><li><b>Pisz kod</b>: pull requesty są mile widziane.</li><li><b>Pogadaj z nami</b> na <a class="tag" href="{DC}">Discordzie Vexocode</a>.</li></ul>"""), "support.html")

page("privacy.html", "Privacy and changes", sub("Privacy and changes", "Prywatność i zmiany", f"""
<h3>Privacy</h3><ul><li>No telemetry and no account. Cold Fox sends us no data about your browsing.</li><li>Ads and trackers are blocked by default.</li><li>Default search is DuckDuckGo; you choose on first launch.</li><li>Private windows keep no history, and drop their cookies and cache when the last one closes.</li><li>The weather widget, only if you use it, sends the city you type to open-meteo.com to look it up, then that city's coordinates each time it fetches the forecast.</li><li>Once a day Cold Fox asks GitHub for the number of the latest release. GitHub sees your IP address; you can turn this off in Settings > About Cold Fox.</li><li>If you have extensions, their updates are checked with Mozilla about once a day, which sends each extension's id and version, the engine version, your operating system and language.</li><li>When you finish the first-launch setup, a thank-you page on coldfox.pages.dev opens in a tab.</li><li>The engine fetches its own data from Mozilla and the blocking lists from easylist.to. The <a class="tag" href="{GH}#connections-cold-fox-makes-by-itself">full list of connections</a> is on GitHub.</li></ul>
<h3>Changes</h3><p><b>Version 0.2.0:</b> a Polish interface, extension updates, extension sidebars, menus and shortcuts, a notice when a newer version is out, private windows, padlock and certificate card, site permissions, reader view, tab search, tab dragging, pinning and muting, a history panel (deleting there now also clears the engine's own record), saved passwords in Settings with CSV import and export, bookmark folders, form suggestions, screenshots, printing with a preview, pausing and resuming downloads, zoom remembered per site, spell checking, picture in picture, keyboard and screen reader support, a fuller right-click menu, site isolation and a stronger sandbox. Tab sleeping is now off until you turn it on.</p><p><b>First public version:</b> own interface, sleeping tabs, ad blocking, import, themes, extensions with toolbar buttons, Settings page, installer.</p>""", f"""
<h3>Prywatność</h3><ul><li>Bez telemetrii i bez konta. Cold Fox nie wysyła do nas żadnych danych o tym, co przeglądasz.</li><li>Reklamy i śledzenie są domyślnie blokowane.</li><li>Domyślna wyszukiwarka to DuckDuckGo; wybierasz ją przy pierwszym uruchomieniu.</li><li>Okna prywatne nie zapisują historii, a ciasteczka i pamięć podręczną usuwają po zamknięciu ostatniego z nich.</li><li>Widżet pogody, tylko jeśli z niego korzystasz, wysyła wpisaną nazwę miasta do open-meteo.com, żeby je znaleźć, a potem przy każdym pobraniu prognozy jego współrzędne.</li><li>Raz dziennie Cold Fox pyta GitHuba o numer najnowszego wydania. GitHub widzi Twój adres IP; można to wyłączyć w Ustawienia > O programie.</li><li>Gdy masz rozszerzenia, mniej więcej raz dziennie Mozilla jest pytana o ich aktualizacje: dostaje identyfikator i wersję każdego, wersję silnika, system operacyjny i język.</li><li>Po zakończeniu kreatora przy pierwszym uruchomieniu w karcie otwiera się strona z podziękowaniem na coldfox.pages.dev.</li><li>Silnik pobiera swoje dane od Mozilli, a listy blokujące z easylist.to. <a class="tag" href="{GH}#connections-cold-fox-makes-by-itself">Pełny spis połączeń</a> jest na GitHubie.</li></ul>
<h3>Zmiany</h3><p><b>Wersja 0.2.0:</b> polski interfejs, aktualizacje rozszerzeń, ich panele boczne, menu i skróty, informacja o nowej wersji, okna prywatne, kłódka i karta certyfikatu, uprawnienia stron, tryb czytania, szukanie kart, przeciąganie, przypinanie i wyciszanie kart, panel historii (usunięcie czyści teraz także własny zapis silnika), zapisane hasła w Ustawieniach z importem i eksportem CSV, foldery zakładek, podpowiedzi w formularzach, zrzuty ekranu, drukowanie z podglądem, wstrzymywanie i wznawianie pobierania, powiększenie pamiętane dla witryny, sprawdzanie pisowni, obraz w obrazie, obsługa klawiaturą i czytnikami ekranu, pełniejsze menu pod prawym przyciskiem, izolacja stron i mocniejsza piaskownica. Usypianie kart jest teraz wyłączone, dopóki go nie włączysz.</p><p><b>Pierwsza publiczna wersja:</b> własny interfejs, usypianie kart, blokada reklam, import, motywy, rozszerzenia z przyciskami na pasku, strona Ustawień, instalator.</p>"""), "privacy.html")

page("licenses.html", "Licenses", sub("Licenses", "Licencje", f"""
<p>Cold Fox is licensed under the <b>Mozilla Public License 2.0</b>. Source: <a class="tag" href="{GH}">GitHub</a>.</p>
<p>The Gecko engine and its libraries are made by Mozilla and others and keep their own licenses. "Firefox" and the Firefox logo are Mozilla trademarks and are not used by Cold Fox. Cold Fox is not affiliated with or endorsed by Mozilla.</p>""", f"""
<p>Cold Fox ma licencję <b>Mozilla Public License 2.0</b>. Kod źródłowy: <a class="tag" href="{GH}">GitHub</a>.</p>
<p>Silnik Gecko i jego biblioteki tworzy Mozilla i inni, a one zachowują własne licencje. „Firefox" i logo Firefoksa to znaki towarowe Mozilli i Cold Fox ich nie używa. Cold Fox nie jest powiązany z Mozillą ani przez nią wspierany.</p>"""), "licenses.html")

page("languages.html", "Languages", '<div class="wrap page"><h1>' + i("n_langs") + '</h1><p>' + i("langs_t") + '</p><div class="langgrid">' + "".join(f'<a href="#" data-l="{c}">{n}</a>' for c, n in LANGS) + '</div></div>', "")

page("thanks.html", "Thanks", f'''<div class="wrap"><div class="thanks"><img src="img/logo.svg" alt=""><h1 data-b="en">Thanks for being with us!</h1><h1 data-b="pl">Dzięki, że jesteś z nami!</h1><p style="color:#9FB6CC;font-size:19px" data-b="en">Cold Fox is ready. Leave tracks in snow, not on the web.</p><p style="color:#9FB6CC;font-size:19px" data-b="pl">Cold Fox jest gotowy. Swój ślad zostawiaj na śniegu, nie w sieci.</p>
<div class="cards" style="margin:36px 0;text-align:left"><a class="card c1" href="{GH}"><b>GitHub</b><span data-b="en">The code is open.</span><span data-b="pl">Kod jest otwarty.</span></a><a class="card c2" href="{GH}/issues"><b><span data-b="en">Report a bug</span><span data-b="pl">Zgłoś błąd</span></b><span data-b="en">Help us improve.</span><span data-b="pl">Pomóż nam się poprawiać.</span></a><a class="card c3" href="{DC}"><b>Discord</b>dsc.gg/vexocode</a><a class="card c4" href="support.html"><b><span data-b="en">Contribute</span><span data-b="pl">Współpraca</span></b><span data-b="en">Translate, code, test.</span><span data-b="pl">Tłumacz, koduj, testuj.</span></a></div>
<p class="tag">Cold Fox × Vexocode</p></div></div>''', "")
print("ok")
