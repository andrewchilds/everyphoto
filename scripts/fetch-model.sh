#!/bin/sh
# Downloads the ArcFace face-recognition model (InsightFace buffalo_l, w600k_r50.onnx, ~170 MB).
# The InsightFace pretrained models are licensed for non-commercial use.
set -eu
cd "$(dirname "$0")/.."
mkdir -p models
if [ -f models/w600k_r50.onnx ]; then echo "models/w600k_r50.onnx already present"; exit 0; fi
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fL --progress-bar -o "$tmp/buffalo_l.zip" https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_l.zip
unzip -o -j "$tmp/buffalo_l.zip" w600k_r50.onnx -d models
