process.env.DATABASE_URL = 'postgresql://unused:unused@127.0.0.1:1/isolated';
process.env.JWT_SECRET = 'test-only-key-never-use-in-production-000000000';
process.env.ML_PREDICT_URL = 'http://127.0.0.1:18991/predict';
process.env.WORKER_ENABLED = 'false';
