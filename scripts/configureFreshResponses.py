"""Update only the response-reuse flags; never print configuration contents."""
from pathlib import Path
from os import replace

root=Path('/opt/twitter-api')
env=root/'.env.production'
compose=root/'docker-compose.production.yml'
text=env.read_text()
for key in ('READ_THROUGH_CACHE_ENABLED','LIVE_DATA_PLANE_ENABLED'):
    lines=text.splitlines()
    matching=[i for i,line in enumerate(lines) if line.startswith(key+'=')]
    if len(matching)>1: raise RuntimeError('Duplicate response-cache flag; configuration unchanged')
    if matching: lines[matching[0]]=key+'=false'
    else: lines.append(key+'=false')
    text='\n'.join(lines)+'\n'
yaml=compose.read_text()
anchor='  environment:\n'
if yaml.count(anchor)!=1: raise RuntimeError('Ambiguous Compose environment; configuration unchanged')
for key in ('READ_THROUGH_CACHE_ENABLED','LIVE_DATA_PLANE_ENABLED'):
    lines=yaml.splitlines()
    matches=[i for i,line in enumerate(lines) if line.lstrip().startswith(key+':')]
    if len(matches)>1: raise RuntimeError('Duplicate response-cache Compose flag')
    if matches: lines[matches[0]]='    '+key+': "false"'
    else:
        index=lines.index('  environment:')+1
        lines.insert(index,'    '+key+': "false"')
    yaml='\n'.join(lines)+'\n'
env_temp=root/'.env.production.fresh-response.tmp'
compose_temp=root/'docker-compose.production.fresh-response.tmp'
env_temp.touch(mode=0o600,exist_ok=False)
try:
    env_temp.write_text(text)
    compose_temp.write_text(yaml)
    compose_temp.chmod(compose.stat().st_mode & 0o777)
    replace(env_temp,env)
    replace(compose_temp,compose)
finally:
    env_temp.unlink(missing_ok=True)
    compose_temp.unlink(missing_ok=True)
print('Response reuse disabled; operational Redis configuration preserved')
