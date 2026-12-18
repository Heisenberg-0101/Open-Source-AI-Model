import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  FileSpreadsheet,
  FolderGit2,
  Layers,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import type { HubModel } from '../data/platformData';
import { createHubRepo, formatBytes, HubActorIdentity, uploadRepoArtifact } from '../lib/hubClient';
import {
  cancelTrainingJob,
  CheckpointRecord,
  createDatasetVersion,
  createTrainingJob,
  DatasetFormat,
  DatasetRepositoryRecord,
  DatasetValidationStatus,
  deleteTrainingJob,
  downloadCheckpointFile,
  downloadDatasetFile,
  fetchCheckpointFileBlob,
  FineTuneJobRecord,
  FineTuneMethod,
  startTrainingJob,
  StudioApiError,
  TrainingConfigSpec,
  uploadDatasetFile,
  validateDatasetVersion,
  WorkerProbeResult,
} from '../lib/studioClient';
import { CodeBlock } from './CodeBlock';

interface DatasetsFineTuningViewProps {
  datasets: DatasetRepositoryRecord[];
  jobs: FineTuneJobRecord[];
  models: HubModel[];
  workerStatus: WorkerProbeResult | null;
  actor: HubActorIdentity | null;
  initialSubTab?: 'datasets' | 'fine-tuning';
  onRefreshStudio: () => Promise<void>;
  onRefreshHub: () => Promise<void>;
  onOpenModelRepo?: (namespace: string, slug: string) => void;
}

function statusTone(status: DatasetValidationStatus): string {
  if (status === 'passed') return 'text-emerald-700 dark:text-emerald-400';
  if (status === 'warning') return 'text-amber-700 dark:text-amber-400';
  return 'text-rose-700 dark:text-rose-400';
}

function jobStatusTone(status: FineTuneJobRecord['status']): string {
  if (status === 'completed') return 'text-emerald-700 dark:text-emerald-400';
  if (status === 'running') return 'text-blue-700 dark:text-blue-400';
  if (status === 'failed') return 'text-rose-700 dark:text-rose-400';
  if (status === 'cancelled') return 'text-amber-700 dark:text-amber-400';
  return 'text-[#63a0ab] dark:text-[#6698a0]';
}

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined) return 'null';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

export function DatasetsFineTuningView({
  datasets,
  jobs,
  models,
  workerStatus,
  actor,
  initialSubTab = 'datasets',
  onRefreshStudio,
  onRefreshHub,
  onOpenModelRepo,
}: DatasetsFineTuningViewProps) {
  const [subTab, setSubTab] = useState<'datasets' | 'fine-tuning'>(initialSubTab);

  // Dataset Studio state
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>(datasets[0]?.id ?? '');
  const [selectedVersionTag, setSelectedVersionTag] = useState<string>('');
  const [datasetInspectorTab, setDatasetInspectorTab] = useState<'preview' | 'schema' | 'validation'>('preview');
  const [previewMode, setPreviewMode] = useState<'table' | 'json'>('table');
  const [previewPage, setPreviewPage] = useState<number>(1);
  const previewPageSize = 10;

  const [showNewVersionForm, setShowNewVersionForm] = useState(false);
  const [newVersionTag, setNewVersionTag] = useState('v1.1.0');
  const [newVersionFormat, setNewVersionFormat] = useState<DatasetFormat>('JSONL');
  const [newVersionNotes, setNewVersionNotes] = useState('');
  const [datasetFeedback, setDatasetFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [datasetBusy, setDatasetBusy] = useState(false);
  const datasetFileInputRef = useRef<HTMLInputElement | null>(null);

  // Fine-Tuning Config state
  const [customBaseModel, setCustomBaseModel] = useState('Qwen/Qwen2.5-0.5B-Instruct');
  const [useCustomModel, setUseCustomModel] = useState(false);
  const [jobName, setJobName] = useState('qwen25-lora-instruct-run');
  const [baseModel, setBaseModel] = useState(models[0]?.id ?? 'Qwen/Qwen2.5-0.5B-Instruct');
  const [trainDatasetId, setTrainDatasetId] = useState(datasets[0]?.id ?? '');
  const [trainDatasetVersion, setTrainDatasetVersion] = useState(datasets[0]?.currentVersion ?? 'v1.0.0');
  const [method, setMethod] = useState<FineTuneMethod>('LoRA');
  const [loraRank, setLoraRank] = useState(16);
  const [loraAlpha, setLoraAlpha] = useState(32);
  const [loraDropout, setLoraDropout] = useState(0.05);
  const [targetModules, setTargetModules] = useState('q_proj,v_proj');
  const [epochs, setEpochs] = useState(1);
  const [maxSteps, setMaxSteps] = useState(50);
  const [batchSize, setBatchSize] = useState(2);
  const [gradAccum, setGradAccum] = useState(4);
  const [learningRate, setLearningRate] = useState(0.0002);
  const [maxSeqLength, setMaxSeqLength] = useState(512);
  const [evalSplit, setEvalSplit] = useState(0.1);
  const [precision, setPrecision] = useState<'bf16' | 'fp16' | 'fp32'>('bf16');
  const [seed, setSeed] = useState(42);
  const [showYamlPreview, setShowYamlPreview] = useState(false);

  // Fine-Tuning Jobs Monitor state
  const [selectedJobId, setSelectedJobId] = useState<string>(jobs[0]?.id ?? '');
  const [jobInspectorTab, setJobInspectorTab] = useState<'metrics' | 'logs' | 'checkpoints'>('metrics');
  const [jobBusy, setJobBusy] = useState(false);
  const [jobFeedback, setJobFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [publishingCkpt, setPublishingCkpt] = useState<string | null>(null);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === selectedDatasetId) ?? datasets[0] ?? null,
    [datasets, selectedDatasetId]
  );

  useEffect(() => {
    if (activeDataset) {
      if (!selectedDatasetId) setSelectedDatasetId(activeDataset.id);
      const hasVer = activeDataset.versions.some((v) => v.tag === selectedVersionTag);
      if (!hasVer) {
        setSelectedVersionTag(activeDataset.currentVersion || activeDataset.versions[0]?.tag || 'v1.0.0');
      }
    }
  }, [activeDataset, selectedDatasetId, selectedVersionTag]);

  useEffect(() => {
    if (datasets.length > 0 && !datasets.some((d) => d.id === trainDatasetId)) {
      setTrainDatasetId(datasets[0].id);
      setTrainDatasetVersion(datasets[0].currentVersion || datasets[0].versions[0]?.tag || 'v1.0.0');
    }
  }, [datasets, trainDatasetId]);

  useEffect(() => {
    if (jobs.length > 0 && !jobs.some((j) => j.id === selectedJobId)) {
      setSelectedJobId(jobs[0].id);
    }
  }, [jobs, selectedJobId]);

  // Poll while any job is running on worker
  useEffect(() => {
    const anyRunning = jobs.some((j) => j.status === 'running');
    if (!anyRunning) return;
    const timer = window.setInterval(() => {
      void onRefreshStudio();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [jobs, onRefreshStudio]);

  const activeVersion = useMemo(() => {
    if (!activeDataset) return null;
    return (
      activeDataset.versions.find((v) => v.tag === selectedVersionTag) ??
      activeDataset.versions[0] ??
      null
    );
  }, [activeDataset, selectedVersionTag]);

  const previewRows = activeVersion?.previewRows ?? [];
  const totalPreviewPages = Math.max(1, Math.ceil(previewRows.length / previewPageSize));
  const safePreviewPage = Math.min(previewPage, totalPreviewPages);
  const pagedRows = previewRows.slice(
    (safePreviewPage - 1) * previewPageSize,
    safePreviewPage * previewPageSize
  );
  const previewColumns = useMemo(() => {
    if (activeVersion && activeVersion.columns.length > 0) {
      return activeVersion.columns.map((c) => c.name);
    }
    const keys = new Set<string>();
    pagedRows.forEach((r) => Object.keys(r).forEach((k) => keys.add(k)));
    return Array.from(keys);
  }, [activeVersion, pagedRows]);

  const selectedTrainDataset = useMemo(
    () => datasets.find((d) => d.id === trainDatasetId) ?? datasets[0] ?? null,
    [datasets, trainDatasetId]
  );

  const selectedJob = useMemo(
    () => jobs.find((j) => j.id === selectedJobId) ?? jobs[0] ?? null,
    [jobs, selectedJobId]
  );

  const effectiveBaseModel = useCustomModel ? customBaseModel.trim() : baseModel;
  const maxEpochsLimit = workerStatus?.resourceLimits.maxEpochs ?? 10;
  const maxStepsLimit = workerStatus?.resourceLimits.maxSteps ?? 2000;
  const maxRankLimit = workerStatus?.resourceLimits.maxLoraRank ?? 64;

  const generatedPipelineYaml = `job_name: ${jobName}
base_model: ${effectiveBaseModel}
dataset:
  repository: ${trainDatasetId}
  version: ${trainDatasetVersion}
  eval_split: ${evalSplit}
peft:
  method: ${method.toLowerCase()}
  r: ${loraRank}
  lora_alpha: ${loraAlpha}
  lora_dropout: ${loraDropout}
  target_modules: [${targetModules
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
    .join(', ')}]
training:
  epochs: ${epochs}
  max_steps: ${maxSteps}
  per_device_batch_size: ${batchSize}
  gradient_accumulation_steps: ${gradAccum}
  learning_rate: ${learningRate}
  max_seq_length: ${maxSeqLength}
  precision: ${precision}
  seed: ${seed}`;

  const generatedCliCommand = `python3 backend/worker/train_lora_worker.py \\
  --job-id ${selectedJob?.id ?? 'ft_preview'} \\
  --base-model "${effectiveBaseModel}" \\
  --dataset-path ".openforge-storage/datasets/${trainDatasetId}/refs/${trainDatasetVersion}/<file>" \\
  --output-dir ".openforge-storage/training/${selectedJob?.id ?? 'ft_preview'}" \\
  --method ${method} --lora-r ${loraRank} --lora-alpha ${loraAlpha} \\
  --epochs ${epochs} --max-steps ${maxSteps} --batch-size ${batchSize} --grad-accum ${gradAccum} \\
  --lr ${learningRate} --max-seq-length ${maxSeqLength} --eval-split ${evalSplit}`;

  const handleCreateVersion = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeDataset || !newVersionTag.trim()) return;
    setDatasetBusy(true);
    setDatasetFeedback(null);
    try {
      const res = await createDatasetVersion(
        activeDataset.namespace,
        activeDataset.slug,
        {
          tag: newVersionTag.trim(),
          format: newVersionFormat,
          releaseNotes: newVersionNotes.trim() || `Dataset version ${newVersionTag.trim()}`,
        },
        actor
      );
      setSelectedVersionTag(res.version.tag);
      setShowNewVersionForm(false);
      setNewVersionNotes('');
      await onRefreshStudio();
      setDatasetFeedback({
        type: 'ok',
        text: `Created version ${res.version.tag}. Upload a .csv, .jsonl, or .parquet file to populate rows.`,
      });
    } catch (err) {
      setDatasetFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to create dataset version.',
      });
    } finally {
      setDatasetBusy(false);
    }
  };

  const handleUploadFile = async (file: File) => {
    if (!activeDataset || !activeVersion) return;
    setDatasetBusy(true);
    setDatasetFeedback(null);
    try {
      const res = await uploadDatasetFile(
        activeDataset.namespace,
        activeDataset.slug,
        activeVersion.tag,
        file,
        actor
      );
      setPreviewPage(1);
      await onRefreshStudio();
      setDatasetFeedback({
        type: 'ok',
        text: `Uploaded ${res.artifact.filename} (${formatBytes(res.artifact.sizeBytes)}, ${res.version.rowCount} rows, validation: ${res.version.validationStatus}).`,
      });
    } catch (err) {
      setDatasetFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Dataset upload failed.',
      });
    } finally {
      setDatasetBusy(false);
    }
  };

  const handleRunValidation = async () => {
    if (!activeDataset || !activeVersion) return;
    setDatasetBusy(true);
    setDatasetFeedback(null);
    try {
      const res = await validateDatasetVersion(
        activeDataset.namespace,
        activeDataset.slug,
        activeVersion.tag,
        actor
      );
      await onRefreshStudio();
      setDatasetFeedback({
        type: res.version.validationStatus === 'failed' ? 'err' : 'ok',
        text: `Validation completed: ${res.version.validationStatus.toUpperCase()} (${res.version.validationChecks.length} checks).`,
      });
    } catch (err) {
      setDatasetFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Validation failed.',
      });
    } finally {
      setDatasetBusy(false);
    }
  };

  const handleDownloadDatasetArtifact = async (filename: string) => {
    if (!activeDataset || !activeVersion) return;
    try {
      await downloadDatasetFile(
        activeDataset.namespace,
        activeDataset.slug,
        activeVersion.tag,
        filename,
        actor
      );
    } catch (err) {
      setDatasetFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to download dataset artifact.',
      });
    }
  };

  const buildTrainingPayload = (): TrainingConfigSpec => ({
    jobName: jobName.trim(),
    baseModel: effectiveBaseModel,
    datasetId: trainDatasetId,
    datasetVersion: trainDatasetVersion,
    method,
    loraRank,
    loraAlpha,
    loraDropout,
    targetModules,
    epochs,
    maxSteps,
    batchSize,
    gradAccum,
    learningRate,
    maxSeqLength,
    evalSplit,
    precision,
    seed,
  });

  const handleSaveConfig = async (executeImmediately: boolean) => {
    setJobBusy(true);
    setJobFeedback(null);
    try {
      const { job } = await createTrainingJob(buildTrainingPayload(), actor);
      setSelectedJobId(job.id);
      if (!executeImmediately) {
        await onRefreshStudio();
        setJobFeedback({
          type: 'ok',
          text: `Saved training configuration ${job.id} (status: configured). Click "Execute on Worker" to run on the compute node.`,
        });
        return;
      }
      try {
        const started = await startTrainingJob(job.id, actor);
        setSelectedJobId(started.job.id);
        await onRefreshStudio();
        setJobFeedback({
          type: 'ok',
          text: `Dispatched job ${started.job.id} to PyTorch LoRA compute worker.`,
        });
      } catch (startErr) {
        await onRefreshStudio();
        if (startErr instanceof StudioApiError && startErr.status === 503) {
          setJobInspectorTab('logs');
          setJobFeedback({
            type: 'err',
            text: `Worker Execution Blocked (HTTP 503): ${startErr.message}`,
          });
        } else {
          setJobFeedback({
            type: 'err',
            text: startErr instanceof Error ? startErr.message : 'Worker failed to start job.',
          });
        }
      }
    } catch (err) {
      setJobFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to save training configuration.',
      });
    } finally {
      setJobBusy(false);
    }
  };

  const handleExecuteExistingJob = async (jobId: string) => {
    setJobBusy(true);
    setJobFeedback(null);
    try {
      const res = await startTrainingJob(jobId, actor);
      setSelectedJobId(res.job.id);
      await onRefreshStudio();
      setJobFeedback({
        type: 'ok',
        text: `Job ${jobId} is running on compute worker.`,
      });
    } catch (err) {
      await onRefreshStudio();
      setJobInspectorTab('logs');
      setJobFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Compute worker rejected execution.',
      });
    } finally {
      setJobBusy(false);
    }
  };

  const handleCancelJob = async (jobId: string) => {
    setJobBusy(true);
    setJobFeedback(null);
    try {
      await cancelTrainingJob(jobId, actor);
      await onRefreshStudio();
      setJobFeedback({ type: 'ok', text: `Sent SIGTERM to training job ${jobId}.` });
    } catch (err) {
      setJobFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to cancel training job.',
      });
    } finally {
      setJobBusy(false);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    setJobBusy(true);
    setJobFeedback(null);
    try {
      await deleteTrainingJob(jobId, actor);
      await onRefreshStudio();
      setJobFeedback({ type: 'ok', text: `Deleted job record ${jobId}.` });
    } catch (err) {
      setJobFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to delete job record.',
      });
    } finally {
      setJobBusy(false);
    }
  };

  const handlePublishAdapterToHub = async (job: FineTuneJobRecord, ckpt: CheckpointRecord) => {
    if (job.status !== 'completed') return;
    setPublishingCkpt(ckpt.name);
    setJobFeedback(null);
    try {
      const namespace = actor?.handle || 'achen_infra';
      const slug = `${job.config.jobName}-${ckpt.name}`
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '-')
        .slice(0, 64);

      const readme = `# ${namespace}/${slug}

Fine-tuned **${job.config.method}** adapter (\`r=${job.config.loraRank}\`, \`alpha=${job.config.loraAlpha}\`) trained on \`${job.config.datasetId}@${job.config.datasetVersion}\`.

## Verified Evaluation Metrics
- **Base Model**: \`${job.config.baseModel}\`
- **Global Step**: ${job.evaluation?.globalStep ?? job.currentStep}
- **Eval Loss**: ${job.evaluation ? job.evaluation.evalLoss.toFixed(4) : 'N/A'}
- **Perplexity**: ${job.evaluation ? job.evaluation.perplexity.toFixed(2) : 'N/A'}
- **Trainable Parameters**: ${job.evaluation ? `${job.evaluation.trainableParams.toLocaleString()} (${job.evaluation.trainablePct.toFixed(2)}%)` : 'N/A'}
`;

      try {
        await createHubRepo(
          {
            namespace,
            slug,
            name: slug,
            creator: namespace,
            task: 'chat',
            supportedTasks: ['chat', 'tool-calling'],
            architecture: 'LoRA Adapter',
            framework: 'PyTorch / PEFT',
            parametersB: 0.5,
            contextLength: job.config.maxSeqLength,
            fileFormat: 'LoRA',
            license: 'Apache-2.0',
            visibility: 'public',
            summary: `${job.config.method} r=${job.config.loraRank} adapter trained from ${job.config.baseModel} on ${job.config.datasetId}`,
            readmeMarkdown: readme,
            versionTag: 'v1.0.0',
            quantizationTag: 'lora-fp16',
          },
          actor
        );
      } catch {
        // Repo may already exist; upload files directly into v1.0.0
      }

      for (const f of ckpt.files) {
        if (f.filename.endsWith('.safetensors') || f.filename.endsWith('.json') || f.filename.endsWith('.md')) {
          const blobFile = await fetchCheckpointFileBlob(job.id, ckpt.name, f.filename, actor);
          await uploadRepoArtifact(namespace, slug, 'v1.0.0', blobFile, 'lora-fp16', actor);
        }
      }

      await onRefreshHub();
      setJobFeedback({
        type: 'ok',
        text: `Published verified LoRA checkpoint ${ckpt.name} to Model Hub repository ${namespace}/${slug}.`,
      });
      if (onOpenModelRepo) {
        onOpenModelRepo(namespace, slug);
      }
    } catch (err) {
      setJobFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to publish checkpoint to Model Hub.',
      });
    } finally {
      setPublishingCkpt(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Studio Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#12232d] dark:bg-[#0d1c22] rounded-[2px] w-fit">
          <button
            type="button"
            onClick={() => setSubTab('datasets')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              subTab === 'datasets'
                ? 'bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                : 'text-[#63a0ab] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-slate-200'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Dataset Repositories ({datasets.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('fine-tuning')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              subTab === 'fine-tuning'
                ? 'bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                : 'text-[#63a0ab] dark:text-[#6698a0] hover:text-[#a4dce6] dark:hover:text-slate-200'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Fine-Tuning Studio ({jobs.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void onRefreshStudio()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Sync Studio State</span>
        </button>
      </div>

      {subTab === 'datasets' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Dataset Repo Directory */}
          <div className="xl:col-span-4 border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1f3b47] dark:border-[#233c44] flex items-center justify-between">
              <span className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                Registered Repositories
              </span>
              <span className="text-xs font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                {datasets.length} repos
              </span>
            </div>

            {datasets.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#518994] dark:text-[#6698a0]">
                No dataset repositories match the active filter.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-[#172a30]">
                {datasets.map((ds) => {
                  const latest =
                    ds.versions.find((v) => v.tag === ds.currentVersion) ?? ds.versions[0];
                  const isSelected = ds.id === activeDataset?.id;
                  return (
                    <button
                      key={ds.id}
                      type="button"
                      onClick={() => {
                        setSelectedDatasetId(ds.id);
                        setSelectedVersionTag(ds.currentVersion);
                        setPreviewPage(1);
                        setDatasetFeedback(null);
                      }}
                      className={`w-full text-left p-4 transition-colors ${
                        isSelected
                          ? 'bg-blue-50/70 dark:bg-blue-950/30'
                          : 'hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee] break-all">
                          {ds.namespace}/{ds.slug}
                        </span>
                        <span className="text-xs font-mono text-[#518994] dark:text-[#6698a0] shrink-0">
                          {ds.format}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#63a0ab] dark:text-[#6698a0] line-clamp-2">
                        {ds.description || 'Structured training dataset repository.'}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                        <span>
                          {ds.currentVersion} · {(latest?.rowCount ?? 0).toLocaleString()} rows ·{' '}
                          {formatBytes(latest?.totalSizeBytes ?? 0)}
                        </span>
                        {latest && (
                          <span className={`capitalize font-sans font-medium ${statusTone(latest.validationStatus)}`}>
                            {latest.validationStatus}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Active Dataset Inspector */}
          {activeDataset && activeVersion && (
            <div className="xl:col-span-8 space-y-4">
              <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-5">
                {/* Header & Version Controls */}
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#518994] dark:text-[#6698a0]">
                      <span>{activeDataset.visibility}</span>
                      <span>·</span>
                      <span>{activeDataset.license}</span>
                      <span>·</span>
                      <span>owner @{activeDataset.owner}</span>
                    </div>
                    <h2 className="mt-1 text-lg font-semibold font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                      {activeDataset.namespace}/{activeDataset.slug}
                    </h2>
                    {activeDataset.description && (
                      <p className="mt-1 text-xs text-[#63a0ab] dark:text-[#6698a0]">
                        {activeDataset.description}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 text-xs text-[#63a0ab] dark:text-[#6698a0]">
                      <span>Version</span>
                      <select
                        value={activeVersion.tag}
                        onChange={(e) => {
                          setSelectedVersionTag(e.target.value);
                          setPreviewPage(1);
                        }}
                        className="px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                      >
                        {activeDataset.versions.map((v) => (
                          <option key={v.tag} value={v.tag}>
                            {v.tag} ({v.rowCount} rows)
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowNewVersionForm((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New Version</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTrainDatasetId(activeDataset.id);
                        setTrainDatasetVersion(activeVersion.tag);
                        setSubTab('fine-tuning');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md hover:bg-slate-800 dark:hover:bg-[#162b36] transition-colors"
                    >
                      <Cpu className="w-3.5 h-3.5" />
                      <span>Fine-Tune on Version</span>
                    </button>
                  </div>
                </div>

                {showNewVersionForm && (
                  <form
                    onSubmit={(e) => void handleCreateVersion(e)}
                    className="p-4 border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0b161d] dark:bg-[#05080b] grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
                  >
                    <label className="block space-y-1">
                      <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Version Tag</span>
                      <input
                        type="text"
                        required
                        value={newVersionTag}
                        onChange={(e) => setNewVersionTag(e.target.value)}
                        placeholder="v1.1.0"
                        className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Format</span>
                      <select
                        value={newVersionFormat}
                        onChange={(e) => setNewVersionFormat(e.target.value as DatasetFormat)}
                        className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                      >
                        <option value="JSONL">JSONL</option>
                        <option value="CSV">CSV</option>
                        <option value="Parquet">Parquet</option>
                      </select>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Release Notes</span>
                      <input
                        type="text"
                        value={newVersionNotes}
                        onChange={(e) => setNewVersionNotes(e.target.value)}
                        placeholder="Deduplicated & re-tokenized split"
                        className="w-full px-2.5 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee]"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={datasetBusy}
                      className="px-3 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md disabled:opacity-50"
                    >
                      Create Version
                    </button>
                  </form>
                )}

                {datasetFeedback && (
                  <div
                    className={`p-3 rounded-md border text-xs flex items-center gap-2 ${
                      datasetFeedback.type === 'ok'
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
                    }`}
                  >
                    {datasetFeedback.type === 'ok' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{datasetFeedback.text}</span>
                  </div>
                )}

                {/* Dataset Metadata Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {[
                    { label: 'Format', value: activeVersion.format },
                    { label: 'Rows', value: activeVersion.rowCount.toLocaleString() },
                    { label: 'Size', value: formatBytes(activeVersion.totalSizeBytes) },
                    { label: 'Avg Tokens', value: `${activeVersion.avgTokens} (${activeVersion.minTokens}–${activeVersion.maxTokens})` },
                    { label: 'Duplicates', value: activeVersion.duplicateRows.toLocaleString() },
                    { label: 'Schema Kind', value: activeVersion.detectedSchemaKind },
                  ].map((m) => (
                    <div
                      key={m.label}
                      className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0b161d]/70 dark:bg-[#05080b]/60"
                    >
                      <div className="text-xs text-[#518994] dark:text-[#6698a0]">{m.label}</div>
                      <div className="mt-1 text-xs font-mono font-semibold tabular-nums text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                        {m.value}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Upload & Artifact Storage Section */}
                <div className="p-4 border border-dashed border-[#254654] dark:border-[#2b4850] rounded-md bg-[#0b161d]/50 dark:bg-[#05080b]/40 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                        Upload Dataset Split ({activeVersion.tag})
                      </div>
                      <div className="text-xs text-[#518994] dark:text-[#6698a0]">
                        Supports .csv, .jsonl / .ndjson, and .parquet (PAR1 container verified, up to 64 MB).
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        ref={datasetFileInputRef}
                        type="file"
                        accept=".csv,.jsonl,.ndjson,.parquet"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            void handleUploadFile(file);
                            e.target.value = '';
                          }
                        }}
                      />
                      <button
                        type="button"
                        disabled={datasetBusy}
                        onClick={() => datasetFileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md hover:bg-slate-800 dark:hover:bg-[#162b36] disabled:opacity-50"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{datasetBusy ? 'Uploading & Validating…' : 'Upload File'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={datasetBusy || activeVersion.artifacts.length === 0}
                        onClick={() => void handleRunValidation()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#070c10] text-[#78b8c3] dark:text-[#b4dce2] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] disabled:opacity-50"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Validate Data</span>
                      </button>
                    </div>
                  </div>

                  {activeVersion.artifacts.length > 0 && (
                    <div className="divide-y divide-slate-200 dark:divide-[#172a30] border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0f1d26] dark:bg-[#070c10]">
                      {activeVersion.artifacts.map((art) => (
                        <div
                          key={art.id}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <FileSpreadsheet className="w-3.5 h-3.5 text-[#477983] shrink-0" />
                            <span className="font-mono font-medium text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                              {art.filename}
                            </span>
                            <span className="font-mono tabular-nums text-[#518994] dark:text-[#6698a0]">
                              {formatBytes(art.sizeBytes)}
                            </span>
                            <span className="font-mono text-[#477983] hidden sm:inline">
                              sha256:{art.sha256.slice(0, 12)}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDownloadDatasetArtifact(art.filename)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] text-[#78b8c3] dark:text-[#b4dce2]"
                          >
                            <Download className="w-3 h-3" />
                            <span>Download</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Dataset Inspector Tabs: Preview / Schema / Validation */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f3b47] dark:border-[#233c44] pb-2">
                    <div className="flex items-center gap-4 text-xs">
                      {[
                        { id: 'preview', label: `Data Preview (${previewRows.length})` },
                        { id: 'schema', label: `Column Schema (${activeVersion.columns.length})` },
                        { id: 'validation', label: `Validation (${activeVersion.validationChecks.length})` },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setDatasetInspectorTab(tab.id as 'preview' | 'schema' | 'validation')}
                          className={`pb-2 -mb-2.5 border-b-2 font-medium transition-colors ${
                            datasetInspectorTab === tab.id
                              ? 'border-slate-900 dark:border-slate-100 text-[#a4dce6] dark:text-[#8fe3ee]'
                              : 'border-transparent text-[#518994] dark:text-[#6698a0] hover:text-[#8ecdd7] dark:hover:text-slate-200'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {datasetInspectorTab === 'preview' && (
                      <div className="flex items-center gap-1 p-0.5 bg-[#12232d] dark:bg-[#0d1c22] rounded text-xs">
                        <button
                          type="button"
                          onClick={() => setPreviewMode('table')}
                          className={`px-2 py-0.5 rounded ${
                            previewMode === 'table'
                              ? 'bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                              : 'text-[#518994] dark:text-[#6698a0]'
                          }`}
                        >
                          Table
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewMode('json')}
                          className={`px-2 py-0.5 rounded ${
                            previewMode === 'json'
                              ? 'bg-[#0f1d26] dark:bg-[#070c10] text-[#a4dce6] dark:text-[#8fe3ee] shadow-xs'
                              : 'text-[#518994] dark:text-[#6698a0]'
                          }`}
                        >
                          JSON
                        </button>
                      </div>
                    )}
                  </div>

                  {datasetInspectorTab === 'preview' && (
                    <div className="space-y-3">
                      {pagedRows.length === 0 ? (
                        <div className="p-6 text-center text-xs text-[#518994] dark:text-[#6698a0] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                          No rows loaded in {activeVersion.tag} yet. Upload a .csv, .jsonl, or .parquet file above.
                        </div>
                      ) : previewMode === 'table' ? (
                        <div className="overflow-x-auto border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#518994] dark:text-[#6698a0]">
                                <th className="py-2 px-3 font-medium w-10">#</th>
                                {previewColumns.map((col) => (
                                  <th key={col} className="py-2 px-3 font-mono font-medium">
                                    {col}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200 dark:divide-[#172a30]">
                              {pagedRows.map((row, idx) => (
                                <tr key={idx} className="align-top">
                                  <td className="py-2.5 px-3 font-mono tabular-nums text-[#477983]">
                                    {(safePreviewPage - 1) * previewPageSize + idx + 1}
                                  </td>
                                  {previewColumns.map((col) => (
                                    <td
                                      key={col}
                                      className="py-2.5 px-3 font-mono text-[#78b8c3] dark:text-[#8cc0c7] max-w-xs break-words"
                                    >
                                      {formatCellValue(row[col])}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <pre className="p-3 text-xs font-mono bg-slate-950 text-slate-200 rounded-md overflow-x-auto max-h-96">
                          {JSON.stringify(pagedRows, null, 2)}
                        </pre>
                      )}

                      {previewRows.length > previewPageSize && (
                        <div className="flex items-center justify-between text-xs text-[#518994] dark:text-[#6698a0] tabular-nums">
                          <span>
                            Page {safePreviewPage} of {totalPreviewPages} ({previewRows.length} preview rows)
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={safePreviewPage <= 1}
                              onClick={() => setPreviewPage((p) => Math.max(1, p - 1))}
                              className="px-2.5 py-1 border border-[#1f3b47] dark:border-[#2b4850] rounded disabled:opacity-40"
                            >
                              Previous
                            </button>
                            <button
                              type="button"
                              disabled={safePreviewPage >= totalPreviewPages}
                              onClick={() => setPreviewPage((p) => Math.min(totalPreviewPages, p + 1))}
                              className="px-2.5 py-1 border border-[#1f3b47] dark:border-[#2b4850] rounded disabled:opacity-40"
                            >
                              Next
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {datasetInspectorTab === 'schema' && (
                    <div className="overflow-x-auto border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#518994] dark:text-[#6698a0]">
                            <th className="py-2 px-3 font-medium">Column</th>
                            <th className="py-2 px-3 font-medium">Type</th>
                            <th className="py-2 px-3 font-medium text-right">Null Count</th>
                            <th className="py-2 px-3 font-medium">Sample Value</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-[#172a30] tabular-nums">
                          {activeVersion.columns.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="py-4 px-3 text-center text-[#518994] dark:text-[#6698a0]">
                                No column schema detected yet. Upload a dataset artifact to infer schema.
                              </td>
                            </tr>
                          ) : (
                            activeVersion.columns.map((col) => (
                              <tr key={col.name}>
                                <td className="py-2 px-3 font-mono font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                                  {col.name}
                                </td>
                                <td className="py-2 px-3 font-mono text-[#63a0ab] dark:text-[#6698a0]">
                                  {col.type}
                                </td>
                                <td className="py-2 px-3 font-mono text-right text-[#78b8c3] dark:text-[#8cc0c7]">
                                  {col.nullCount}
                                </td>
                                <td className="py-2 px-3 font-mono text-[#63a0ab] dark:text-[#6698a0] max-w-md truncate">
                                  {col.sampleValue}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {datasetInspectorTab === 'validation' && (
                    <div className="divide-y divide-slate-200 dark:divide-[#172a30] border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                      {activeVersion.validationChecks.map((check) => (
                        <div key={check.name} className="p-3 flex items-start justify-between gap-3 text-xs">
                          <div className="space-y-0.5">
                            <div className="font-medium text-[#a4dce6] dark:text-[#8fe3ee]">
                              {check.name}
                            </div>
                            <div className="text-[#63a0ab] dark:text-[#6698a0]">{check.detail}</div>
                          </div>
                          <span className={`font-mono uppercase font-semibold shrink-0 ${statusTone(check.status)}`}>
                            {check.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {/* Compute Worker Readiness & Enforced Resource Limits */}
          <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-[#518994]" />
                  <h2 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    PyTorch &amp; Hugging Face PEFT Compute Worker Status
                  </h2>
                  <span
                    className={`text-xs font-mono font-semibold uppercase ${
                      workerStatus?.ready
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {workerStatus?.ready ? 'Ready' : 'Unconfigured'}
                  </span>
                </div>
                <p className="text-xs text-[#63a0ab] dark:text-[#6698a0]">
                  {workerStatus?.detail ?? 'Probing configured compute worker runtime…'}
                </p>
              </div>

              <button
                type="button"
                onClick={() => void onRefreshStudio()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] text-[#78b8c3] dark:text-[#b4dce2]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Re-Probe Worker</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0b161d]/70 dark:bg-[#05080b]/60 space-y-1">
                <div className="text-[#518994] dark:text-[#6698a0]">Worker Mode &amp; Device</div>
                <div className="font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                  {workerStatus?.mode ?? 'unconfigured'} · {workerStatus?.accelerator ?? 'Unavailable'}
                </div>
                <div className="font-mono text-[#518994] dark:text-[#6698a0]">
                  python: {workerStatus?.pythonBin ?? 'python3'}
                </div>
              </div>

              <div className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0b161d]/70 dark:bg-[#05080b]/60 space-y-1">
                <div className="text-[#518994] dark:text-[#6698a0]">ML Runtime Packages</div>
                <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono tabular-nums">
                  {['torch', 'transformers', 'peft', 'datasets', 'pyarrow'].map((pkg) => {
                    const info = workerStatus?.packages?.[pkg];
                    return (
                      <span
                        key={pkg}
                        className={
                          info?.installed
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        }
                      >
                        {pkg}: {info?.installed ? info.version || 'ok' : 'missing'}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md bg-[#0b161d]/70 dark:bg-[#05080b]/60 space-y-1">
                <div className="text-[#518994] dark:text-[#6698a0]">Controlled Resource Limits</div>
                <div className="font-mono tabular-nums text-[#8ecdd7] dark:text-[#b4dce2]">
                  Max Concurrent: {workerStatus?.activeJobs ?? 0}/{workerStatus?.resourceLimits.maxConcurrentJobs ?? 1} · Max Epochs: {maxEpochsLimit} · Max Steps: {maxStepsLimit} · Timeout: {workerStatus?.resourceLimits.maxRuntimeSeconds ?? 1800}s
                </div>
              </div>
            </div>

            {workerStatus && !workerStatus.ready && (
              <div className="p-3.5 rounded-md border border-amber-200 dark:border-amber-800/80 bg-amber-50/70 dark:bg-amber-950/20 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>No Active Training Compute Worker Connected — Zero-Simulation Policy Enforced</span>
                </div>
                <p>
                  You can validate datasets, save bounded training recipes, and export worker manifests below, but{' '}
                  <strong>Execute on Worker</strong> will return HTTP 503 until you either set{' '}
                  <code className="font-mono px-1 py-0.5 bg-amber-100 dark:bg-amber-900/50 rounded">
                    TRAINING_WORKER_URL
                  </code>{' '}
                  or install PyTorch dependencies in your worker Python environment via{' '}
                  <code className="font-mono px-1 py-0.5 bg-amber-100 dark:bg-amber-900/50 rounded">
                    pip install -r backend/requirements-worker.txt
                  </code>
                  .
                </p>
              </div>
            )}
          </div>

          {jobFeedback && (
            <div
              className={`p-3.5 rounded-md border text-xs flex items-start gap-2 ${
                jobFeedback.type === 'ok'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                  : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
              }`}
            >
              {jobFeedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{jobFeedback.text}</span>
            </div>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left Column: Training Configuration Form */}
            <div className="xl:col-span-5 space-y-4">
              <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    PyTorch LoRA Training Config
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowYamlPreview((v) => !v)}
                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {showYamlPreview ? 'Hide Spec' : 'View YAML & CLI'}
                  </button>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Run Name</span>
                  <input
                    type="text"
                    value={jobName}
                    onChange={(e) => setJobName(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                  />
                </label>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Base Model</span>
                    <button
                      type="button"
                      onClick={() => setUseCustomModel((v) => !v)}
                      className="text-xs text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {useCustomModel ? 'Pick from Hub' : 'Enter Hugging Face ID'}
                    </button>
                  </div>
                  {useCustomModel ? (
                    <input
                      type="text"
                      value={customBaseModel}
                      onChange={(e) => setCustomBaseModel(e.target.value)}
                      placeholder="Qwen/Qwen2.5-0.5B-Instruct"
                      className="w-full px-3 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  ) : (
                    <select
                      value={baseModel}
                      onChange={(e) => setBaseModel(e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    >
                      <option value="Qwen/Qwen2.5-0.5B-Instruct">Qwen/Qwen2.5-0.5B-Instruct (HF)</option>
                      <option value="TinyLlama/TinyLlama-1.1B-Chat-v1.0">TinyLlama/TinyLlama-1.1B-Chat-v1.0 (HF)</option>
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className="col-span-2 block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Dataset Repository</span>
                    <select
                      value={trainDatasetId}
                      onChange={(e) => {
                        const dsId = e.target.value;
                        setTrainDatasetId(dsId);
                        const match = datasets.find((d) => d.id === dsId);
                        if (match) setTrainDatasetVersion(match.currentVersion);
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    >
                      {datasets.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.id} ({d.format})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Version</span>
                    <select
                      value={trainDatasetVersion}
                      onChange={(e) => setTrainDatasetVersion(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    >
                      {(selectedTrainDataset?.versions ?? []).map((v) => (
                        <option key={v.tag} value={v.tag}>
                          {v.tag}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">PEFT Method</span>
                    <select
                      value={method}
                      onChange={(e) => setMethod(e.target.value as FineTuneMethod)}
                      className="w-full px-2 py-1.5 text-xs border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    >
                      <option value="LoRA">LoRA</option>
                      <option value="QLoRA">QLoRA</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Precision</span>
                    <select
                      value={precision}
                      onChange={(e) => setPrecision(e.target.value as 'bf16' | 'fp16' | 'fp32')}
                      className="w-full px-2 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    >
                      <option value="bf16">bf16</option>
                      <option value="fp16">fp16</option>
                      <option value="fp32">fp32</option>
                    </select>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">LoRA Rank (≤{maxRankLimit})</span>
                    <input
                      type="number"
                      min={2}
                      max={maxRankLimit}
                      value={loraRank}
                      onChange={(e) => setLoraRank(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">LoRA Alpha</span>
                    <input
                      type="number"
                      min={4}
                      max={128}
                      value={loraAlpha}
                      onChange={(e) => setLoraAlpha(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Dropout</span>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      max={0.5}
                      value={loraDropout}
                      onChange={(e) => setLoraDropout(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Target Modules</span>
                    <input
                      type="text"
                      value={targetModules}
                      onChange={(e) => setTargetModules(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs font-mono border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Epochs (≤{maxEpochsLimit})</span>
                    <input
                      type="number"
                      min={1}
                      max={maxEpochsLimit}
                      value={epochs}
                      onChange={(e) => setEpochs(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Max Steps (≤{maxStepsLimit})</span>
                    <input
                      type="number"
                      min={1}
                      max={maxStepsLimit}
                      value={maxSteps}
                      onChange={(e) => setMaxSteps(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Learning Rate</span>
                    <input
                      type="number"
                      step="0.00001"
                      min={0.000001}
                      max={0.01}
                      value={learningRate}
                      onChange={(e) => setLearningRate(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-4 gap-2">
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Batch</span>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={batchSize}
                      onChange={(e) => setBatchSize(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Grad Accum</span>
                    <input
                      type="number"
                      min={1}
                      max={32}
                      value={gradAccum}
                      onChange={(e) => setGradAccum(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Seq Len</span>
                    <input
                      type="number"
                      min={64}
                      max={4096}
                      value={maxSeqLength}
                      onChange={(e) => setMaxSeqLength(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-[#63a0ab] dark:text-[#6698a0]">Eval Split</span>
                    <input
                      type="number"
                      step="0.05"
                      min={0.05}
                      max={0.4}
                      value={evalSplit}
                      onChange={(e) => setEvalSplit(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs font-mono tabular-nums border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#a4dce6] dark:text-[#8fe3ee]"
                    />
                  </label>
                </div>

                <input type="hidden" value={seed} />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={jobBusy || !jobName.trim()}
                    onClick={() => void handleSaveConfig(false)}
                    className="py-2 px-3 text-xs font-medium border border-[#1f3b47] dark:border-[#2b4850] rounded-md bg-[#0f1d26] dark:bg-[#05080b] text-[#8ecdd7] dark:text-[#8fe3ee] hover:bg-[#0b161d] dark:hover:bg-[#0d1c22] disabled:opacity-50"
                  >
                    Save Training Config
                  </button>
                  <button
                    type="button"
                    disabled={jobBusy || !jobName.trim()}
                    onClick={() => void handleSaveConfig(true)}
                    className="inline-flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md hover:bg-slate-800 dark:hover:bg-[#162b36] disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Execute on Worker</span>
                  </button>
                </div>
              </div>

              {showYamlPreview && (
                <div className="space-y-3">
                  <CodeBlock
                    title="Controlled Training Recipe"
                    language="YAML"
                    filename="train_config.yaml"
                    code={generatedPipelineYaml}
                  />
                  <CodeBlock
                    title="PyTorch Worker Dispatch Command"
                    language="BASH"
                    filename="run_worker.sh"
                    code={generatedCliCommand}
                  />
                </div>
              )}
            </div>

            {/* Right Column: Fine-Tuning Job Queue, Logs, Evaluation Metrics & Checkpoints */}
            <div className="xl:col-span-7 space-y-4">
              {jobs.length === 0 ? (
                <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-8 text-center space-y-2">
                  <Layers className="w-6 h-6 text-[#477983] mx-auto" />
                  <h3 className="text-sm font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                    No Fine-Tuning Runs Recorded Yet
                  </h3>
                  <p className="text-xs text-[#63a0ab] dark:text-[#6698a0] max-w-md mx-auto">
                    Training progress, loss curves, and LoRA checkpoints only appear after a real training job executes on a connected PyTorch compute worker.
                  </p>
                </div>
              ) : (
                <>
                  {/* Job Cards Selector */}
                  <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] divide-y divide-slate-200 dark:divide-[#172a30]">
                    {jobs.map((job) => {
                      const isSelected = job.id === selectedJob?.id;
                      return (
                        <div
                          key={job.id}
                          onClick={() => setSelectedJobId(job.id)}
                          className={`p-4 cursor-pointer space-y-2.5 transition-colors ${
                            isSelected
                              ? 'bg-blue-50/60 dark:bg-blue-950/25'
                              : 'hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]/40'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <div className="text-xs font-mono text-[#518994] dark:text-[#6698a0]">
                                {job.id} · {job.config.method} (r={job.config.loraRank}) · {job.config.datasetId}@{job.config.datasetVersion}
                              </div>
                              <div className="text-sm font-semibold font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                                {job.config.jobName}
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className={`text-xs font-mono font-semibold uppercase tabular-nums ${jobStatusTone(job.status)}`}>
                                {job.status} · {job.progressPct}%
                              </span>
                              {job.status === 'running' ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleCancelJob(job.id);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-400 rounded hover:bg-rose-50 dark:hover:bg-rose-950/30"
                                >
                                  <Square className="w-3 h-3" />
                                  <span>Cancel</span>
                                </button>
                              ) : (
                                <>
                                  {job.status !== 'completed' && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleExecuteExistingJob(job.id);
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-xs bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded"
                                    >
                                      <Play className="w-3 h-3" />
                                      <span>Execute</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    aria-label={`Delete ${job.id}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void handleDeleteJob(job.id);
                                    }}
                                    className="p-1 text-[#477983] hover:text-rose-600 dark:hover:text-rose-400"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="w-full h-1.5 bg-[#12232d] dark:bg-[#0d1c22] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-slate-900 dark:bg-[#12232d] transition-all"
                              style={{ width: `${job.progressPct}%` }}
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#518994] dark:text-[#6698a0] tabular-nums">
                            <span>Base: {job.config.baseModel}</span>
                            <span>
                              Steps: {job.currentStep} / {job.totalSteps} · Epoch {job.currentEpoch}/{job.config.epochs}
                            </span>
                            <span>
                              {job.metrics.length > 0
                                ? `Loss ${job.metrics[job.metrics.length - 1].trainLoss.toFixed(4)}`
                                : 'No worker metrics recorded'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Active Job Details Inspector */}
                  {selectedJob && (
                    <div className="border border-[#1f3b47] dark:border-[#233c44] rounded-[2px] bg-[#0f1d26] dark:bg-[#070c10] p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f3b47] dark:border-[#233c44] pb-3">
                        <div>
                          <div className="text-xs font-mono text-[#518994] dark:text-[#6698a0]">
                            Active Inspector · {selectedJob.id}
                          </div>
                          <h3 className="text-sm font-semibold font-mono text-[#a4dce6] dark:text-[#8fe3ee]">
                            {selectedJob.config.jobName}
                          </h3>
                        </div>
                        <div className="flex items-center gap-4 text-xs">
                          {[
                            { id: 'metrics', label: 'Evaluation & Loss', icon: Activity },
                            { id: 'logs', label: `Logs (${selectedJob.logs.length})`, icon: Terminal },
                            { id: 'checkpoints', label: `Checkpoints (${selectedJob.checkpoints.length})`, icon: FolderGit2 },
                          ].map((tab) => {
                            const Icon = tab.icon;
                            return (
                              <button
                                key={tab.id}
                                type="button"
                                onClick={() => setJobInspectorTab(tab.id as 'metrics' | 'logs' | 'checkpoints')}
                                className={`inline-flex items-center gap-1.5 pb-2 -mb-3.5 border-b-2 font-medium transition-colors ${
                                  jobInspectorTab === tab.id
                                    ? 'border-slate-900 dark:border-slate-100 text-[#a4dce6] dark:text-[#8fe3ee]'
                                    : 'border-transparent text-[#518994] dark:text-[#6698a0]'
                                }`}
                              >
                                <Icon className="w-3.5 h-3.5" />
                                <span>{tab.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {selectedJob.failureReason && (
                        <div className="p-3 rounded-md border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-300">
                          <strong>Worker Status:</strong> {selectedJob.failureReason}
                        </div>
                      )}

                      {jobInspectorTab === 'metrics' && (
                        <div className="space-y-4">
                          {selectedJob.evaluation ? (
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                              <div className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                                <div className="text-xs text-[#518994] dark:text-[#6698a0]">Eval Loss</div>
                                <div className="mt-1 text-base font-mono font-semibold tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                                  {selectedJob.evaluation.evalLoss.toFixed(4)}
                                </div>
                              </div>
                              <div className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                                <div className="text-xs text-[#518994] dark:text-[#6698a0]">Perplexity</div>
                                <div className="mt-1 text-base font-mono font-semibold tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                                  {selectedJob.evaluation.perplexity.toFixed(2)}
                                </div>
                              </div>
                              <div className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                                <div className="text-xs text-[#518994] dark:text-[#6698a0]">Trainable LoRA %</div>
                                <div className="mt-1 text-base font-mono font-semibold tabular-nums text-[#a4dce6] dark:text-[#8fe3ee]">
                                  {selectedJob.evaluation.trainablePct.toFixed(2)}%
                                </div>
                              </div>
                              <div className="p-3 border border-[#1f3b47] dark:border-[#233c44] rounded-md">
                                <div className="text-xs text-[#518994] dark:text-[#6698a0]">Worker Device</div>
                                <div className="mt-1 text-xs font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                                  {selectedJob.evaluation.device}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="p-4 border border-[#1f3b47] dark:border-[#233c44] rounded-md text-xs text-[#518994] dark:text-[#6698a0]">
                              No evaluation metrics recorded yet — metrics populate strictly from the PyTorch evaluation pass after training executes.
                            </div>
                          )}

                          {selectedJob.metrics.length > 0 && (
                            <div className="overflow-x-auto border border-[#1f3b47] dark:border-[#233c44] rounded-md max-h-64">
                              <table className="w-full text-left border-collapse text-xs">
                                <thead>
                                  <tr className="border-b border-[#1f3b47] dark:border-[#233c44] bg-[#0b161d] dark:bg-[#05080b] text-[#518994] dark:text-[#6698a0]">
                                    <th className="py-2 px-3 font-medium">Step</th>
                                    <th className="py-2 px-3 font-medium">Epoch</th>
                                    <th className="py-2 px-3 font-medium text-right">Train Loss</th>
                                    <th className="py-2 px-3 font-medium text-right">Grad Norm</th>
                                    <th className="py-2 px-3 font-medium text-right">LR</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-200 dark:divide-[#172a30] font-mono tabular-nums">
                                  {selectedJob.metrics.map((m) => (
                                    <tr key={m.step}>
                                      <td className="py-1.5 px-3">{m.step}</td>
                                      <td className="py-1.5 px-3">{m.epoch}</td>
                                      <td className="py-1.5 px-3 text-right">{m.trainLoss.toFixed(4)}</td>
                                      <td className="py-1.5 px-3 text-right">{(m.gradNorm ?? 0).toFixed(4)}</td>
                                      <td className="py-1.5 px-3 text-right">{m.learningRate.toExponential(2)}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}

                      {jobInspectorTab === 'logs' && (
                        <div className="bg-slate-950 text-slate-200 rounded-md p-3 font-mono text-xs max-h-72 overflow-y-auto space-y-1.5">
                          {selectedJob.logs.length === 0 ? (
                            <div className="text-[#518994]">No worker logs emitted yet.</div>
                          ) : (
                            selectedJob.logs.map((log, i) => (
                              <div key={i} className="flex items-start gap-2 leading-relaxed">
                                <span className="text-[#518994] shrink-0 tabular-nums">
                                  {log.ts.slice(11, 19)}
                                </span>
                                <span
                                  className={`uppercase shrink-0 ${
                                    log.level === 'error'
                                      ? 'text-rose-400'
                                      : log.level === 'warning'
                                        ? 'text-amber-400'
                                        : 'text-emerald-400'
                                  }`}
                                >
                                  [{log.level}]
                                </span>
                                <span className="break-all">{log.message}</span>
                              </div>
                            ))
                          )}
                        </div>
                      )}

                      {jobInspectorTab === 'checkpoints' && (
                        <div className="space-y-3">
                          {selectedJob.checkpoints.length === 0 ? (
                            <div className="p-4 border border-[#1f3b47] dark:border-[#233c44] rounded-md text-xs text-[#518994] dark:text-[#6698a0]">
                              No LoRA adapter checkpoints on disk yet. Checkpoints (adapter_model.safetensors, adapter_config.json) are saved only when the PyTorch PEFT worker runs.
                            </div>
                          ) : (
                            selectedJob.checkpoints.map((ckpt) => (
                              <div
                                key={ckpt.name}
                                className="p-4 border border-[#1f3b47] dark:border-[#233c44] rounded-md space-y-3"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div>
                                    <div className="text-xs font-mono font-semibold text-[#a4dce6] dark:text-[#8fe3ee]">
                                      {ckpt.name}
                                    </div>
                                    <div className="text-xs text-[#518994] dark:text-[#6698a0] tabular-nums">
                                      Step {ckpt.step} · {ckpt.files.length} files
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={selectedJob.status !== 'completed' || publishingCkpt === ckpt.name}
                                    onClick={() => void handlePublishAdapterToHub(selectedJob, ckpt)}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#0891b2] text-[#ecfeff] dark:bg-[#0e7490] dark:text-[#ecfeff] rounded-md disabled:opacity-40"
                                  >
                                    <Upload className="w-3.5 h-3.5" />
                                    <span>
                                      {publishingCkpt === ckpt.name
                                        ? 'Publishing to Hub…'
                                        : 'Publish Adapter to Model Hub'}
                                    </span>
                                  </button>
                                </div>
                                <div className="divide-y divide-slate-200 dark:divide-[#172a30] border border-[#1f3b47] dark:border-[#233c44] rounded">
                                  {ckpt.files.map((f) => (
                                    <div
                                      key={f.filename}
                                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                                    >
                                      <div className="flex items-center gap-2 min-w-0 font-mono">
                                        <span className="text-[#a4dce6] dark:text-[#8fe3ee] truncate">
                                          {f.filename}
                                        </span>
                                        <span className="text-[#518994] dark:text-[#6698a0] tabular-nums">
                                          {formatBytes(f.sizeBytes)}
                                        </span>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void downloadCheckpointFile(selectedJob.id, ckpt.name, f.filename, actor)
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-1 border border-[#1f3b47] dark:border-[#2b4850] rounded hover:bg-[#0b161d] dark:hover:bg-[#0d1c22]"
                                      >
                                        <Download className="w-3 h-3" />
                                        <span>Download</span>
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
