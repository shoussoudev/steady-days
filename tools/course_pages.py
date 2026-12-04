"""Build the stand-alone lesson pages (published as Claude artifacts) from the same data the app uses.
Usage: python3 tools/course_pages.py OUT_DIR  ->  OUT_DIR/u1.html, OUT_DIR/u2.html, ...
The data lives in web/course/*.json; the page design lives in tools/course-page.html."""
import json,sys,html,pathlib
root=pathlib.Path(__file__).resolve().parent.parent
out=pathlib.Path(sys.argv[1] if len(sys.argv)>1 else "course-pages");out.mkdir(parents=True,exist_ok=True)
tpl=(root/"tools/course-page.html").read_text()
for u in json.loads((root/"web/course/index.json").read_text())["units"]:
    unit=json.loads((root/"web/course"/u["file"]).read_text())
    title=f"Unité {unit['n']} · {unit['title']}"
    page=(tpl.replace("/*UNIT*/null",json.dumps(unit,ensure_ascii=False).replace("</","<\\/"))
          .replace("__TITLE__",html.escape(title)).replace("__JP__",html.escape(unit["jp"])).replace("__INTRO__",html.escape(unit["intro"])))
    (out/f"{unit['id']}.html").write_text(page);print("wrote",out/f"{unit['id']}.html")
