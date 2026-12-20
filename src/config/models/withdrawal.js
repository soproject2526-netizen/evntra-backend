module.exports = (sequelize, DataTypes) => {
  const Withdrawal = sequelize.define(
    "Withdrawal",
    {
      id: {
        type: DataTypes.BIGINT.UNSIGNED,
        autoIncrement: true,
        primaryKey: true,
      },

      organizer_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },

      amount: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: false,
      },
      status: {
        type: DataTypes.ENUM("pending", "approved", "rejected"),
        defaultValue: "pending",
      },
      idempotency_key: {
        type: DataTypes.STRING(128),
        allowNull: true,
      },
    },
    {
      tableName: "withdrawals",
      timestamps: true,
      createdAt: "requested_at",
      updatedAt: false,
    },
  );

  return Withdrawal;
};
