splash serve \
    --served-model-name qwen4-35b \
    --announce-served-name \
    --model unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M \
    --draft-model RadixArk/Qwen4-35B-A3B-Dflash2 \
    --host 127.0.0.1 \
    --port 8001 \
    --no-webui \
    --max-memory 48G \
    --max-context 192K \
    --idle-release off \
    --ple-memory off \
    --weights auto \
    --activations auto \
    --allowed-host localhost \
    --allowed-host 127.0.0.1 \
    --allowed-host host.docker.internal \
    --allowed-host studio-m5.tailf7f547.ts.net \
    --allowed-host davids-macbook-pro.tailf7f547.ts.net \
    --allowed-host desktop-vdfo1e7.tailf7f547.ts.net \
#--model mlx-community/Qwen4-35B-A3B-4bit \
#--model unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M \
#--api-key "${SPLASH_API_KEY}" \
#--language-only \
#splash serve --model incoai/Qwen3.8-27B-Splash --max-context 262144 --host 127.0.0.1 --port 8001 --no-webui
