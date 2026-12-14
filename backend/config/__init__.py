"""Config package initialization — enables PyMySQL fallback if mysqlclient isn't compiled."""
try:
    import pymysql
    pymysql.install_as_MySQLdb()
except ImportError:
    pass
