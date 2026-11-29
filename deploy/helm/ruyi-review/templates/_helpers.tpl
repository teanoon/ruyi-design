{{- define "ruyi.name" -}}
{{ .Release.Name }}
{{- end -}}
{{- define "ruyi.labels" -}}
app.kubernetes.io/name: ruyi-review
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}
{{- define "ruyi.image" -}}
{{ required "image.repository is required" .Values.image.repository }}:{{ required "an explicit image.tag is required" .Values.image.tag }}
{{- end -}}
{{- define "ruyi.env" -}}
- name: DATABASE_URL
  valueFrom:
    secretKeyRef: { name: {{ .Values.existingSecret }}, key: databaseUrl }
- name: RUYI_HOSTED_SIGNING_KEY
  valueFrom:
    secretKeyRef: { name: {{ .Values.existingSecret }}, key: signingKey }
- name: RUYI_HOSTED_S3_KEY
  valueFrom:
    secretKeyRef: { name: {{ .Values.existingSecret }}, key: s3Key }
- name: RUYI_HOSTED_S3_SECRET
  valueFrom:
    secretKeyRef: { name: {{ .Values.existingSecret }}, key: s3Secret }
- { name: RUYI_HOSTED_WORKSPACE_ORIGIN, value: {{ .Values.workspaceOrigin | quote }} }
- { name: RUYI_HOSTED_PREVIEW_DOMAIN, value: {{ .Values.previewDomain | quote }} }
- { name: RUYI_HOSTED_SITE_ROUTES, value: {{ .Values.siteRoutes | default "prefixed" | quote }} }
- { name: RUYI_HOSTED_PREVIEW_PREFIX, value: {{ .Values.previewPrefix | default "" | quote }} }
- { name: RUYI_HOSTED_PORT, value: {{ .Values.port | quote }} }
- { name: RUYI_HOSTED_RETAIN, value: {{ .Values.retainRevisions | quote }} }
- { name: RUYI_HOSTED_CANDIDATE_TTL, value: {{ .Values.candidateTtl | quote }} }
- { name: RUYI_HOSTED_S3_BUCKET, value: {{ .Values.objects.bucket | quote }} }
{{- if .Values.objects.enabled }}
- { name: RUYI_HOSTED_S3_ENDPOINT, value: "http://{{ include "ruyi.name" . }}-objects:9000" }
{{- else }}
- { name: RUYI_HOSTED_S3_ENDPOINT, value: {{ required "objects.endpoint is required when bundled S3 is disabled" .Values.objects.endpoint | quote }} }
{{- end }}
{{- if .Values.accounts.enabled }}
- { name: RUYI_HOSTED_FREE_PROJECTS, value: {{ required "accounts.freeProjects is required" .Values.accounts.freeProjects | quote }} }
- { name: RUYI_HOSTED_FREE_BYTES, value: {{ required "accounts.freeBytes is required" .Values.accounts.freeBytes | quote }} }
{{- with .Values.accounts.trustedProxies }}
- { name: RUYI_HOSTED_TRUSTED_PROXIES, value: {{ . | quote }} }
{{- end }}
{{- if .Values.accounts.mail.capture }}
- { name: RUYI_HOSTED_LOCAL_MAIL_CAPTURE, value: /mail/inbox }
{{- else }}
- { name: RUYI_HOSTED_MAIL_RELAY, value: {{ required "accounts.mail.relay is required" .Values.accounts.mail.relay | quote }} }
- name: RUYI_HOSTED_MAIL_RELAY_TOKEN
  valueFrom:
    secretKeyRef: { name: {{ .Values.existingSecret }}, key: mailRelayToken }
{{- end }}
{{- if .Values.accounts.payment.sandbox }}
- { name: RUYI_HOSTED_SANDBOX_PAYMENTS, value: "1" }
{{- else if .Values.accounts.payment.relay }}
- { name: RUYI_HOSTED_PAYMENT_RELAY, value: {{ .Values.accounts.payment.relay | quote }} }
- { name: RUYI_HOSTED_PAYMENT_CHECKOUT_ORIGIN, value: {{ required "accounts.payment.checkoutOrigin is required" .Values.accounts.payment.checkoutOrigin | quote }} }
- name: RUYI_HOSTED_PAYMENT_TOKEN
  valueFrom:
    secretKeyRef: { name: {{ .Values.existingSecret }}, key: paymentRelayToken }
- name: RUYI_HOSTED_PAYMENT_CALLBACK_KEY
  valueFrom:
    secretKeyRef: { name: {{ .Values.existingSecret }}, key: paymentCallbackKey }
{{- end }}
{{- end }}
{{- if .Values.tls.enabled }}
- { name: RUYI_HOSTED_TLS_CERT, value: /tls/tls.crt }
- { name: RUYI_HOSTED_TLS_KEY, value: /tls/tls.key }
{{- end }}
{{- end -}}

{{- define "ruyi.wait" -}}
initContainers:
  - name: wait-dependencies
    image: {{ include "ruyi.image" . | quote }}
    imagePullPolicy: {{ .Values.image.pullPolicy }}
    command: [node, --input-type=module, -e]
    args:
      - |
        import pg from 'pg';
        const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 2000 });
        let ready = false;
        for (let n = 0; n < 60; n++) {
          try {
            await pool.query('SELECT 1');
            {{- if .Values.objects.enabled }}
            const response = await fetch(process.env.RUYI_HOSTED_S3_ENDPOINT + '/minio/health/ready', { signal: AbortSignal.timeout(2000) });
            if (!response.ok) throw new Error('Object storage is starting');
            {{- end }}
            ready = true; break;
          } catch { await new Promise(resolve => setTimeout(resolve, 2000)); }
        }
        await pool.end();
        if (!ready) { console.error('Dependencies not ready'); process.exitCode = 1; }
    env:
      {{- include "ruyi.env" . | nindent 6 }}
    resources:
      {{- toYaml .Values.resources | nindent 6 }}
{{- end -}}
