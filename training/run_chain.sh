#!/usr/bin/env bash
# The whole chain for one size, continuing wherever it was interrupted:
#   bash run_chain.sh 6M 260 4
# (size, millions of tokens of general language, epochs of her own dialogues)
cd "$(dirname "$0")" || exit 1
export PYTHONIOENCODING=utf8
size=${1:-6M}
tokens=${2:-260}
epochs=${3:-4}
py=.venv/Scripts/python

training() { powershell.exe -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \"Name like 'python%'\" | Where-Object { \$_.CommandLine -match 'train.py $1' } | Measure-Object).Count" | tr -d '\r'; }

tries=0
until [ -f "checkpoints/${size}_language_done.pt" ]; do
  if [ "$(training language)" = "0" ]; then
    tries=$((tries + 1))
    if [ $tries -gt 4 ]; then echo "language stage keeps failing"; tail -20 data/language.log; exit 1; fi
    echo "(re)starting the language stage, try $tries" >> data/language.log
    $py train.py language --size "$size" --tokens "$tokens" >> data/language.log 2>&1
  else
    sleep 15
  fi
done
grep val data/language.log | tail -2

$py train.py voice --size "$size" --epochs "$epochs" > data/voice.log 2>&1 || { echo "voice stage failed"; tail -20 data/voice.log; exit 1; }
grep -E "epoch|dialogues" data/voice.log
$py export_weights.py --size "$size" --bits 8 || exit 1
$py sample.py --size "$size" --n 154 > data/sample.log 2>&1
tail -4 data/sample.log
