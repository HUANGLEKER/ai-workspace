FROM nginx:1.30.9-alpine3.24@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
RUN apk upgrade --no-cache
COPY --chmod=0644 nginx.conf /etc/nginx/nginx.conf
USER nginx
# 仅探测代理监听端口是否存活（不绕过 mTLS，也不等同于上游 Runtime ready）
HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD nc -z 127.0.0.1 8443 || exit 1
CMD ["nginx", "-g", "daemon off;"]
