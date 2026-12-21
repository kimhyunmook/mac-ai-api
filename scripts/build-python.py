"""Build a standalone backend; MLX remains a separate, opt-in environment."""
from pathlib import Path
import subprocess
import os
import sys
root=Path(__file__).resolve().parents[1]
subprocess.run([sys.executable,'-m','PyInstaller','--noconfirm','--clean','--onedir','--name','mac-ai-api',
    '--distpath',str(root/'backend/dist'),'--workpath',str(root/'backend/build'),
    '--specpath',str(root/'backend/build'),'--paths',str(root/'backend'),
    '--collect-submodules','app','--collect-all','asyncpg','--collect-all','uvicorn','--collect-all','huggingface_hub',
    '--add-data',f'{root}/migrations:migrations','--add-data',f'{root}/skills:skills',str(root/'backend/launcher.py')],check=True,cwd=root,env={**os.environ,"PYINSTALLER_CONFIG_DIR":str(root/"backend/build/.cache")})
