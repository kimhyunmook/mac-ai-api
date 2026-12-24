"""Build a standalone backend; MLX remains a separate, opt-in environment."""
from pathlib import Path
import subprocess
import os
import sys
root=Path(__file__).resolve().parents[1]
subprocess.run([sys.executable,'-m','PyInstaller','--noconfirm','--clean','--onedir','--name','mac-ai-api',
    '--distpath',str(root/'ai/dist'),'--workpath',str(root/'ai/build'),
    '--specpath',str(root/'ai/build'),'--paths',str(root/'ai'),
    '--collect-submodules','app','--collect-all','uvicorn','--collect-all','huggingface_hub',
    '--add-data',f'{root}/skills:skills',str(root/'ai/launcher.py')],check=True,cwd=root,env={**os.environ,"PYINSTALLER_CONFIG_DIR":str(root/"ai/build/.cache")})
