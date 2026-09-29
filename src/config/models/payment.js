// src/models/payment.js

module.exports = (sequelize, DataTypes) => {
  const Payment = sequelize.define(
    "Payment",
    {
      id: {
        type: DataTypes.BIGINT.UNSIGNED,
        primaryKey: true,
        autoIncrement: true,
      },

      order_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
      },

      amount: {
        type: DataTypes.DECIMAL(10, 2),
        allowNull: false,
      },

      currency: {
        type: DataTypes.STRING(10),
        allowNull: false,
        defaultValue: "INR",
      },

      payment_method: {
        type: DataTypes.STRING(50),
        allowNull: false,
      },

      payment_sub_method: {
        type: DataTypes.STRING(50),
        allowNull: true,
      },

      status: {
        type: DataTypes.ENUM("PENDING", "SUCCESS", "FAILED"),
        allowNull: false,
        defaultValue: "PENDING",
      },

      gateway_order_id: {
        type: DataTypes.STRING(100),
        allowNull: true,
      },

      gateway_payment_id: {
        type: DataTypes.STRING(100),
        allowNull: true,
        unique: true,
      },

      gateway_signature: {
        type: DataTypes.STRING(255),
        allowNull: true,
      },

      transaction_id: {
        type: DataTypes.STRING(150),
        allowNull: true,
      },

      failure_reason: {
        type: DataTypes.STRING(500),
        allowNull: true,
      },
    },
    {
      tableName: "payments",
      underscored: true,
      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",
    }
  );

  Payment.associate = (models) => {
    Payment.belongsTo(models.Order, {
      foreignKey: "order_id",
      as: "order",
    });
  };

  return Payment;
};