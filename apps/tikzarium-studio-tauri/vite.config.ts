import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|scheduler)/,
              priority: 30,
            },
            {
              name: 'vendor-ui',
              test: /node_modules[\\/](lucide-react|motion|framer-motion)/,
              priority: 25,
            },
            {
              name: 'domain-extensions',
              test: /src[\\/]domain[\\/]tikzExtensionsSuite/,
              priority: 22,
            },
            {
              name: 'domain-tikz-cst-adv',
              test: /src[\\/]domain[\\/]tikz-cst[\\/](relationalGeometrySolver|structuralLayouts|scientificPackageAdapters|pathActionGraph)/,
              priority: 24,
            },
            {
              name: 'domain-tikz-cst',
              test: /src[\\/]domain[\\/]tikz-cst[\\/]/,
              priority: 23,
            },
            {
              name: 'domain-ledgers',
              test: /src[\\/]domain[\\/](requirementsLedger|insightsAndPlans|workspaceAndEngineeringStageBundle|scientificNotationsAndAuditBundle)/,
              priority: 20,
            },
            {
              name: 'studio-canvas',
              test: /src[\\/]components[\\/](CanvasStage|canvas[\\/])/,
              priority: 15,
            },
            {
              name: 'studio-inspector',
              test: /src[\\/]components[\\/](InspectorAndHelpPane|inspector[\\/])/,
              priority: 15,
            },
            {
              name: 'studio-editor',
              test: /src[\\/]components[\\/](TexSourceEditor|editor[\\/])/,
              priority: 15,
            },
            {
              name: 'studio-explorer',
              test: /src[\\/](components[\\/]FigureCollectionExplorerModal|domain[\\/]figureCollectionCatalog)/,
              priority: 16,
            },
            {
              name: 'studio-workbench-shared',
              test: /src[\\/]components[\\/]workbench[\\/]/,
              priority: 17,
            },
            {
              name: 'studio-asymptote',
              test: /src[\\/](components[\\/]AsymptoteWorkbenchModal|domain[\\/](asymptoteStudio|asymptoteCatalogAndPatch))/,
              priority: 16,
            },
            {
              name: 'studio-typst',
              test: /src[\\/](components[\\/]TypstWorkbenchModal|domain[\\/]typstStudio)/,
              priority: 16,
            },
            {
              name: 'studio-uml',
              test: /src[\\/](components[\\/]UmlWorkbenchModal|domain[\\/]umlStudio)/,
              priority: 16,
            },
            {
              name: 'studio-bpmn',
              test: /src[\\/](components[\\/]BpmnWorkbenchModal|domain[\\/]bpmnStudio)/,
              priority: 16,
            },
            {
              name: 'studio-samples',
              test: /src[\\/]components[\\/]CourseSamplesModal/,
              priority: 16,
            },
            {
              name: 'studio-modals',
              test: /src[\\/]components[\\/](StudioWorkshopsHubModal|PdfManualAnchorModal|PublicationAndHistoryModals|NewDocumentTemplateModal|AdvancedCadAndLayersModal|FormatterRefactorAndCadModal|ScientificAndProjectModals|ScientificNotationsAndOutlinerModal)/,
              priority: 15,
            },
          ],
        },
      },
    },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
});
