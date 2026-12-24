import { useState, type FormEvent } from 'react';
import { Badge, Button, Input, LayerCard, Select, Text } from '@cloudflare/kumo';
import { FlaskIcon } from '@phosphor-icons/react';
import { api, errorMessage } from '../api';
import { PageHeader, Section, toInt } from './ui';
import { GLOBALPING_METHODS, METHODS, PROTOCOLS } from './ServicesSection';
import { t, tItems } from '../i18n';

export interface CheckResult {
  isHealthy: boolean;
  status: 'healthy' | 'unhealthy';
  responseTime: number;
  statusCode: number | null;
  region?: string;
  error?: string | null;
}

export function TestResult({ result }: { result: CheckResult }) {
  return (
    <LayerCard>
      <LayerCard.Primary className="grid gap-2 px-5 py-4">
        <div className="flex items-center gap-2">
          <Badge variant={result.isHealthy ? 'success' : 'error'} appearance="dot">
            {result.isHealthy ? t('Healthy') : t('Unhealthy')}
          </Badge>
          <Text variant="secondary" size="sm">
            {result.responseTime} ms{result.statusCode ? ` · status ${result.statusCode}` : ''}
            {result.region ? ` · ${result.region}` : ''}
          </Text>
        </div>
        {result.error && <Text variant="error" size="sm">{result.error}</Text>}
      </LayerCard.Primary>
    </LayerCard>
  );
}

export function TesterSection() {
  const [engine, setEngine] = useState<'direct' | 'tcp' | 'globalping'>('direct');
  const [protocol, setProtocol] = useState<'http' | 'ping'>('http');
  const [url, setUrl] = useState('');
  const [method, setMethod] = useState('GET');
  const [expected, setExpected] = useState('200');
  const [timeout, setTimeoutMs] = useState('10000');
  const [regions, setRegions] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CheckResult | null>(null);
  const isPing = engine === 'globalping' && protocol === 'ping';

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      setResult(
        await api<CheckResult>('/api/admin/test-check', {
          method: 'POST',
          json: {
            url: url.trim(),
            method: engine === 'globalping' && !(method in GLOBALPING_METHODS) ? 'GET' : method,
            expectedStatus: toInt(expected, 200),
            timeout: toInt(timeout, 10000),
            checkType: engine,
            globalpingType: protocol,
            checkRegions: regions,
          },
        }),
      );
    } catch (err) {
      setResult({ isHealthy: false, status: 'unhealthy', responseTime: 0, statusCode: 0, error: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title={t('Test a check')} description={t('Run a one-off check without saving a service.')} />
      <form onSubmit={run} className="grid gap-6">
        <Section
          title={t('Check settings')}
          footer={<Button type="submit" variant="primary" icon={<FlaskIcon />} loading={busy} disabled={!url.trim()}>{t('Run check')}</Button>}
        >
          <div className="grid items-start gap-4 md:grid-cols-2">
            <Select
              label={t('Check engine')}
              value={engine}
              onValueChange={(v) => setEngine((v as 'direct' | 'tcp' | 'globalping') ?? 'direct')}
              items={tItems({ direct: t('Direct from Worker'), tcp: 'TCP Ping (Direct)', globalping: t('Globalping multi-region') })}
            />
            {engine === 'globalping' && (
              <Select label={t('Protocol')} value={protocol} onValueChange={(v) => setProtocol((v as 'http' | 'ping') ?? 'http')} items={tItems(PROTOCOLS)} />
            )}
          </div>
          <Input
            label={engine === 'tcp' ? t('Host and port') : isPing ? t('Host') : 'URL'}
            required
            dir="ltr"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={engine === 'tcp' ? 'example.com:443' : isPing ? 'example.com' : 'https://api.example.com/health'}
          />
          <div className="grid items-start gap-4 md:grid-cols-3">
            {engine !== 'tcp' && !isPing && (
              <>
                <Select label={t('Method')} value={engine === 'globalping' && !(method in GLOBALPING_METHODS) ? 'GET' : method} onValueChange={(v) => setMethod((v as string) ?? 'GET')} items={tItems(engine === 'globalping' ? GLOBALPING_METHODS : METHODS)} />
                <Input label={t('Expected status')} type="number" value={expected} onChange={(e) => setExpected(e.target.value)} />
              </>
            )}
            <Input label={t('Timeout (ms)')} type="number" value={timeout} onChange={(e) => setTimeoutMs(e.target.value)} />
            {engine === 'globalping' && (
              <Input label={t('Regions')} required={false} value={regions} onChange={(e) => setRegions(e.target.value)} placeholder={t('EU, US, DE, Asia')} />
            )}
          </div>
        </Section>
        {result && (
          <section className="grid gap-3">
            <Text variant="heading" as="h2">{t('Result')}</Text>
            <TestResult result={result} />
          </section>
        )}
      </form>
    </>
  );
}
