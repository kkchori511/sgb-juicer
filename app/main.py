import webview

from . import APP_NAME, VERSION, config
from .api import Api


def _intro_html():
    """실행 인트로(작은 창): 손이 오렌지를 짜 과즙이 떨어지는 반복 애니메이션. 파일이 없으면 인트로 없이 시작."""
    try:
        from .paths import web_dir

        html = (web_dir() / "intro.html").read_text(encoding="utf-8")
    except Exception:
        return None
    return html.replace("v0.0.0", f"v{VERSION}").replace("/*INTRO_FONTS*/", _intro_fonts())


def _intro_fonts():
    """인트로는 html 문자열로 띄워 글꼴 파일 경로를 쓸 수 없다. 이 화면 글자만 남긴 작은 페이퍼로지(각 2KB 안팎)를 data URL로 넣는다."""
    import base64

    from .paths import web_dir

    out = []
    for weight, name in ((800, "intro-Paperlogy-8ExtraBold.woff2"), (600, "intro-Paperlogy-6SemiBold.woff2")):
        try:
            b64 = base64.b64encode((web_dir() / "fonts" / name).read_bytes()).decode()
        except OSError:
            continue
        out.append(f'@font-face{{font-family:"PaperlogyIntro";font-weight:{weight};src:url(data:font/woff2;base64,{b64}) format("woff2")}}')
    return "".join(out)


def selftest(out_path):
    """빌드 확인용(CI): 묶인 라이브러리가 exe 안에서 동작하는지 본다. 창은 띄우지 않는다."""
    import io
    import sys
    import traceback

    lines = []
    try:
        import pypdfium2 as pdfium
        from pypdf import PdfWriter

        from . import scan

        w = PdfWriter()
        w.add_blank_page(width=200, height=200)
        buf = io.BytesIO()
        w.write(buf)
        pdf = pdfium.PdfDocument(buf.getvalue())
        bm = pdf[0].render(scale=1, rev_byteorder=True)
        png = scan._png(bm.width, bm.height, bm.n_channels, bm.stride, bytes(bm.buffer))
        assert png.startswith(b"\x89PNG")
        lines.append("pdfium OK")
        import openpyxl  # noqa: F401
        import webview  # noqa: F401

        from . import web_ok

        lines.append("web OK" if web_ok() else "web MISSING")
        lines.append(f"version {VERSION}")
        if "--after-swap" in sys.argv:
            from . import single, updater

            lines.append("lock OK" if single.acquire(20) else "lock FAILED")
            removed = updater.cleanup_leftovers(60)
            lines.append("leftovers cleaned: " + ",".join(removed))
        code = 0 if "web OK" in lines else 1
    except Exception:
        lines.append(traceback.format_exc())
        code = 1
    with open(out_path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    sys.exit(code)


def main():
    import sys

    if len(sys.argv) >= 3 and sys.argv[1] == "--selftest":
        selftest(sys.argv[2])
    if len(sys.argv) >= 4 and sys.argv[1] == "--selftest-swap":
        # CI: 실행 중인 exe를 실제로 교체하고 새 exe가 자체 시험을 하게 한다
        from . import single, updater

        try:
            if not single.acquire():
                raise RuntimeError("잠금을 얻지 못함")
            updater.swap_and_launch(sys.argv[2], ["--selftest", sys.argv[3], "--after-swap", "--after-update"])
            import time

            time.sleep(1.5)  # 실제 앱처럼 잠시 잠금을 쥔 채 남아 있다가 끝난다
            sys.exit(0)
        except Exception as e:
            with open(sys.argv[3], "w", encoding="utf-8") as f:
                f.write(f"swap failed: {e}")
            sys.exit(1)
    from . import single

    after_update = "--after-update" in sys.argv
    if not single.acquire(20 if after_update else 0):
        single.notify_running()
        return
    from . import backup

    try:
        if backup.recover_interrupted():  # 복원 도중 꺼졌으면 복원 전 상태로
            from . import updater

            updater.log("끝나지 않은 복원을 되돌림")
    except Exception:
        pass
    api = Api()
    geo = config.load().get("window") or {}
    kwargs = {}
    from . import screen_guard

    # 저장된 자리가 지금 모니터 어디에도 보이지 않으면(바깥 모니터를 뺀 경우 등) 버리고 본 모니터에 최대화
    if geo.get("width") and geo.get("height") and geo.get("x", -99999) > -2000 and geo.get("y", -99999) > -2000 and screen_guard.saved_ok(geo):
        kwargs = {"x": geo["x"], "y": geo["y"], "width": geo["width"], "height": geo["height"]}
    else:
        kwargs = {"width": 1366, "height": 860, "maximized": True}  # 첫 실행은 최대화
    intro = _intro_html()
    window = webview.create_window(
        f"{APP_NAME} v{VERSION}",
        url="app/web/index.html",  # pywebview가 앱 루트(_MEIPASS) 기준 내장 서버로 제공
        js_api=api,
        min_size=(1024, 640),
        hidden=bool(intro),  # 인트로를 보이는 동안 숨겨 두고, 화면 준비가 끝나면(app_ready) 보인다
        **{k: v for k, v in kwargs.items() if not (intro and k == "maximized")},
    )
    splash = None
    if intro:
        try:
            splash = webview.create_window(APP_NAME, html=intro, width=420, height=420, frameless=True, resizable=False,
                                           on_top=True, easy_drag=True, background_color="#f6f9fc")
        except Exception:
            splash = None
    api.attach_splash(splash, bool(kwargs.get("maximized")))
    api.attach(window)
    screen_guard.watch(window)  # 켜 둔 동안 모니터를 빼 창이 화면 밖에 남으면 본 모니터로
    window.events.closing += api.on_closing
    webview.start()


if __name__ == "__main__":
    main()
