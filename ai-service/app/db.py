from contextlib import contextmanager
import psycopg
from pgvector.psycopg import register_vector
from app.config import settings


@contextmanager
def get_db_conn():
    if not settings.database_url:
        raise RuntimeError("DATABASE_URL is not configured in ai-service.")
    conn = psycopg.connect(settings.database_url, connect_timeout=10)
    register_vector(conn)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
