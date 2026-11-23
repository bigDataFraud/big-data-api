-- Preserve existing model predictions; rule decisions have no fabricated model data.
ALTER TABLE predicciones
  ADD COLUMN origen_decision TEXT NOT NULL DEFAULT 'modelo',
  ALTER COLUMN puntaje_riesgo DROP NOT NULL,
  ALTER COLUMN version_modelo DROP NOT NULL,
  ALTER COLUMN peticion_modelo DROP NOT NULL,
  ALTER COLUMN umbral_aplicado DROP NOT NULL;

ALTER TABLE predicciones ADD CONSTRAINT origen_decision_valido CHECK (
  (origen_decision = 'modelo'
    AND puntaje_riesgo IS NOT NULL
    AND version_modelo IS NOT NULL
    AND peticion_modelo IS NOT NULL
    AND umbral_aplicado IS NOT NULL)
  OR
  (origen_decision = 'reglas'
    AND resultado = 'Sospechosa'
    AND puntaje_riesgo IS NULL
    AND version_modelo IS NULL
    AND peticion_modelo IS NULL
    AND umbral_aplicado IS NULL
    AND jsonb_typeof(reglas_activadas) = 'array'
    AND reglas_activadas @> '[{"severidad":"critica"}]'::jsonb)
);
