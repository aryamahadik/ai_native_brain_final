"""Platform admin / back-office package.

A SEPARATE concern from workspace roles (auth/roles.py). This governs the COMPANY admin panel —
who can manage all users, plans, discounts, rate limits, billing, etc. across the entire platform.

Identity: a `users.is_admin = true` flag + an `admin_role` (super_admin / admin / support / billing /
analyst / read_only). All admin data lives in the GLOBAL `atmos_auth` DB (never workspace-scoped).
"""
