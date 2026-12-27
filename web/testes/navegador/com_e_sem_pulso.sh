#!/usr/bin/env bash
# Grava dois rostos simulados, um com pulso de 75 bpm e outro sem pulso, e mede
# os dois pela página. Com CARDIOCAM_URL, mede a página publicada.
set -euo pipefail
cd "$(dirname "$0")/../.."
saida="$(mktemp -d)"
trap 'rm -rf "$saida"' EXIT

python ferramentas/gerar_y4m.py --saida "$saida/75.y4m" --bpm 75 --amplitude 0.005 --duracao 48 --largura 320 --altura 240
python ferramentas/gerar_y4m.py --saida "$saida/0.y4m" --bpm 75 --amplitude 0 --duracao 60 --largura 320 --altura 240

CARDIOCAM_VIDEO_FALSO="$saida/75.y4m" node testes/testar_no_navegador.mjs
CARDIOCAM_VIDEO_FALSO="$saida/0.y4m" CARDIOCAM_SEM_PULSO=1 node testes/testar_no_navegador.mjs
