import re


def count_bytes(text: str) -> int:
    """나이스 기준: UTF-8 바이트(한글 3, 영어·숫자·기호·공백 1, 가운뎃점 2, 둥근 따옴표·특수기호·한자 3, 이모지 4), 줄바꿈은 2."""
    t = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    return len(t.encode("utf-8", "surrogatepass")) + t.count("\n")


# 자동 고치기(검토·내보내기, 사용자 지정 2026-12-18): 뜻이 바뀌지 않는 기계적 정리만, 이 순서로.
# 따옴표 목록은 banned.char_repl의 '작은따옴표로' 글자와 같다.
TIDY_QUOTES = "‘’“”\"`´′″＇＂"
TIDY_RULES = [
    (re.compile(r"\t"), " "),                                   # Tab → 한 칸
    (re.compile("[" + re.escape(TIDY_QUOTES) + "]"), "'"),       # 큰따옴표·둥근 따옴표 → '
    (re.compile(r"(?<![^\n\r]) +"), ""),                        # 줄 맨 앞 띄어쓰기
    (re.compile(r" +(?=[.,?!)])"), ""),                          # 문장부호 앞 띄어쓰기(: ~ 는 띄어 쓰기도 해서 뺌)
    (re.compile(r" {2,}"), " "),                                 # 두 칸 이상 → 한 칸
    (re.compile(r" +(?=\r|\n|$)"), ""),                          # 줄 맨 끝 띄어쓰기
]


def tidy_text(text):
    """(고친 글, 고친 곳 수)."""
    t, n = text or "", 0
    for pat, rep in TIDY_RULES:
        t, k = pat.subn(rep, t)
        n += k
    return t, n
