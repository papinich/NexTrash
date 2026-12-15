$ErrorActionPreference = "Stop"
if (!(Test-Path .\.venv\Scripts\python.exe)) {
  py -m venv .venv
}
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
